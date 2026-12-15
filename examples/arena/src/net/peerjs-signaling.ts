import type { DataChannelLike } from '@tickback/netcode';
import type { IceServer } from '@tickback/protocol';
import { type DataConnection, Peer, type PeerOptions } from 'peerjs';
import { type Signaling, SignalingError } from './signaling.js';

export interface BrokerConfig {
  readonly host: string;
  readonly port: number;
  readonly path: string;
  readonly secure: boolean;
}

/** Parses `host:port[/path]` (e.g. from `?broker=localhost:9000`) for a self-hosted PeerJS server. */
export function parseBroker(value: string | null): BrokerConfig | null {
  const m = value?.match(/^([\w.-]+):(\d{1,5})(\/[\w/-]*)?$/);
  if (!m) return null;
  const host = m[1] as string;
  return {
    host,
    port: Number(m[2]),
    path: m[3] ?? '/',
    secure: !['localhost', '127.0.0.1'].includes(host),
  };
}

/** Connection metadata of a spectator (anyone else is the guest). */
const WATCH = 'watch';

const ICE_SERVERS: readonly IceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];

const ERRORS: Record<string, string> = {
  'peer-unavailable': 'This match does not exist anymore. Ask for a new link.',
  network: 'Lost the connection to the signaling service.',
  'server-error': 'The signaling service is unavailable right now. Try again in a moment.',
  'socket-error': 'Could not reach the signaling service.',
  'browser-incompatible': 'This browser does not support WebRTC data channels.',
  'unavailable-id': 'Could not create a match id. Try again.',
};

function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return `tickback-${[...bytes].map((b) => b.toString(36).padStart(2, '0')).join('')}`;
}

/**
 * Signaling through a PeerJS broker: the public one by default, or a
 * self-hosted server. PeerJS only brokers the WebRTC offer/answer; after
 * that the browsers talk directly. Peers behind symmetric NATs need a TURN
 * relay in `iceServers` (the matchmaker's `/ice` hands one out); `relay`
 * forces that path (debugging, and the e2e proof).
 */
export function peerJsSignaling(
  broker: BrokerConfig | null,
  ice: { iceServers?: readonly IceServer[]; relay?: boolean } = {},
): Signaling {
  const config: RTCConfiguration = {
    iceServers: (ice.iceServers?.length ? ice.iceServers : ICE_SERVERS).map((s) => ({
      ...s,
      urls: typeof s.urls === 'string' ? s.urls : [...s.urls],
    })),
    ...(ice.relay ? { iceTransportPolicy: 'relay' as const } : {}),
  };
  const options: PeerOptions = { config, debug: 0, ...broker };
  const peers: Peer[] = [];

  const open = (id?: string) =>
    new Promise<Peer>((resolve, reject) => {
      const peer = id ? new Peer(id, options) : new Peer(options);
      peers.push(peer);
      peer.once('open', () => resolve(peer));
      peer.once('error', (e) => reject(new SignalingError(ERRORS[e.type] ?? e.message)));
    });

  const channelOf = (conn: DataConnection) =>
    new Promise<DataChannelLike>((resolve, reject) => {
      conn.once('open', () => resolve(conn.dataChannel as unknown as DataChannelLike));
      conn.once('error', (e) => reject(new SignalingError(e.message)));
    });

  const connect = async (id: string, role?: string) => {
    const peer = await open();
    const failed = new Promise<never>((_, reject) => {
      peer.on('error', (e) => reject(new SignalingError(ERRORS[e.type] ?? e.message)));
    });
    // PeerJS maps reliable: false to an unordered channel; we send raw bytes on it ourselves.
    const conn = peer.connect(id, {
      reliable: false,
      serialization: 'raw',
      ...(role ? { metadata: { role } } : {}),
    });
    return Promise.race([channelOf(conn), failed]);
  };

  return {
    async host() {
      const peer = await open(randomId());
      let spectator: ((channel: DataChannelLike) => void) | null = null;
      const early: DataChannelLike[] = [];
      const guest = new Promise<DataChannelLike>((resolve, reject) => {
        let taken = false;
        peer.on('connection', (conn) => {
          if ((conn.metadata as { role?: string } | undefined)?.role === WATCH) {
            channelOf(conn).then(
              (channel) => (spectator ? spectator(channel) : early.push(channel)),
              () => {},
            );
            return;
          }
          if (taken) {
            conn.once('open', () => conn.close()); // 1v1: the match is full
            return;
          }
          taken = true;
          channelOf(conn).then(resolve, reject);
        });
        peer.on('error', (e) => reject(new SignalingError(ERRORS[e.type] ?? e.message)));
      });
      return {
        id: peer.id,
        guest,
        onSpectator(handler) {
          spectator = handler;
          for (const channel of early.splice(0)) handler(channel);
        },
      };
    },
    join: (id) => connect(id),
    watch: (id) => connect(id, WATCH),
    close() {
      for (const p of peers) p.destroy();
    },
  };
}
