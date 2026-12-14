import { type DataChannelLike, ROLLBACK_CHANNEL_OPTIONS } from '@tickback/netcode';
import type { IceServer } from '@tickback/protocol';
import type { MatchmakerClient } from './matchmaker.js';

const DEFAULT_ICE: readonly IceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];
const CONNECT_TIMEOUT_MS = 20_000;

type Signal =
  { kind: 'offer' | 'answer'; sdp: string } | { kind: 'ice'; candidate: RTCIceCandidateInit };

/**
 * Opens a WebRTC data channel to the other player of a matchmaker match,
 * using the matchmaker to relay the offer, answer and ICE candidates.
 * Of the two players, the one with the lower index makes the offer. The matchmaker sends the STUN/TURN servers with
 * the match; with TURN, players behind symmetric NATs connect through the
 * relay. `relay` forces that path (debugging, and the e2e proof).
 */
export function matchChannel(
  client: MatchmakerClient,
  match: string,
  you: number,
  other: number,
  options: { iceServers?: readonly IceServer[]; relay?: boolean } = {},
): { channel: Promise<DataChannelLike>; close(): void } {
  const iceServers = (options.iceServers?.length ? options.iceServers : DEFAULT_ICE).map((s) => ({
    ...s,
    urls: typeof s.urls === 'string' ? s.urls : [...s.urls],
  }));
  const pc = new RTCPeerConnection({
    iceServers,
    ...(options.relay ? { iceTransportPolicy: 'relay' as const } : {}),
  });
  const pending: RTCIceCandidateInit[] = [];
  const signal = (data: Signal) => client.send({ t: 'signal', match, to: other, data });

  pc.addEventListener('icecandidate', (e) => {
    if (e.candidate) signal({ kind: 'ice', candidate: e.candidate.toJSON() });
  });

  const flush = async () => {
    for (const c of pending.splice(0)) await pc.addIceCandidate(c).catch(() => undefined);
  };

  const stop = client.on(async (m) => {
    if (m.t !== 'signal' || m.match !== match || m.from !== other) return;
    const data = m.data as Signal;
    if (data.kind === 'offer') {
      await pc.setRemoteDescription({ type: 'offer', sdp: data.sdp });
      await flush();
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      signal({ kind: 'answer', sdp: answer.sdp ?? '' });
    } else if (data.kind === 'answer') {
      await pc.setRemoteDescription({ type: 'answer', sdp: data.sdp });
      await flush();
    } else if (data.kind === 'ice') {
      if (pc.remoteDescription) await pc.addIceCandidate(data.candidate).catch(() => undefined);
      else pending.push(data.candidate);
    }
  });

  const channel = new Promise<DataChannelLike>((resolve, reject) => {
    const timer = setTimeout(
      () =>
        reject(
          new Error(
            'Could not connect to your opponent. A strict firewall or NAT may be in the way.',
          ),
        ),
      CONNECT_TIMEOUT_MS,
    );
    const ready = (dc: RTCDataChannel) => {
      const done = () => {
        clearTimeout(timer);
        resolve(dc as unknown as DataChannelLike);
      };
      if (dc.readyState === 'open') done();
      else dc.addEventListener('open', done, { once: true });
    };
    if (you < other) {
      ready(pc.createDataChannel('tickback', { ...ROLLBACK_CHANNEL_OPTIONS }));
      void pc.createOffer().then(async (offer) => {
        await pc.setLocalDescription(offer);
        signal({ kind: 'offer', sdp: offer.sdp ?? '' });
      });
    } else {
      pc.addEventListener('datachannel', (e) => ready(e.channel), { once: true });
    }
  });

  return {
    channel,
    close() {
      stop();
      pc.close();
    },
  };
}
