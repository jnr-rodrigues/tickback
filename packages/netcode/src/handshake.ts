import {
  decodePeerMessage,
  encodePeerMessage,
  type PeerMessage,
  PROTOCOL_VERSION,
  type RefuseReason,
} from '@tickback/protocol';
import type { Transport } from './transport.js';

export interface MatchSettings {
  readonly players: number;
  readonly seed: number;
  readonly inputDelay: number;
  /** Game-defined options the host picked (map, mode...), as small integers. */
  readonly options?: readonly number[];
}

export interface HandshakeResult {
  readonly localPlayer: number;
  readonly settings: MatchSettings;
  /** Stops answering late handshake messages (the host keeps answering until then). */
  dispose(): void;
}

export type HandshakeFailure = RefuseReason | 'timeout';

const MESSAGES: Record<HandshakeFailure, string> = {
  'protocol-mismatch':
    'The other player runs a different version of the game. Both need to reload the page.',
  'content-mismatch': 'The other player has different game content (maps, weapons or rules).',
  'match-full': 'This match already has all its players.',
  left: 'The other player left.',
  timeout: 'Could not reach the other player.',
};

export class HandshakeError extends Error {
  readonly reason: HandshakeFailure;
  /** True when the other side refused; false when this side detected the problem. */
  readonly remote: boolean;
  constructor(reason: HandshakeFailure, remote: boolean) {
    super(MESSAGES[reason]);
    this.name = 'HandshakeError';
    this.reason = reason;
    this.remote = remote;
  }
}

interface CommonOptions {
  /** Identifies the game content and rules; peers must match exactly. */
  readonly fingerprint: number;
  readonly timeoutMs?: number;
  /** How often hello is resent while waiting (the channel is lossy). */
  readonly retryMs?: number;
  /** Protocol version to announce (tests use it to simulate old clients). */
  readonly version?: number;
}

export interface HostOptions extends CommonOptions {
  readonly settings: MatchSettings;
  /** Slot given to the guest. Default 1. */
  readonly guestPlayer?: number;
  /** Slot of the host. Default 0. */
  readonly hostPlayer?: number;
}

function run(
  transport: Transport,
  remotePeer: number,
  options: CommonOptions,
  onMessage: (
    m: PeerMessage,
    send: (m: PeerMessage) => void,
    done: (result: Omit<HandshakeResult, 'dispose'> | HandshakeError) => void,
  ) => void,
): Promise<HandshakeResult> {
  const version = options.version ?? PROTOCOL_VERSION;
  const send = (m: PeerMessage) => transport.send(remotePeer, encodePeerMessage(m));
  return new Promise((resolve, reject) => {
    let settled = false;
    const hello = () => send({ t: 'hello', version, fingerprint: options.fingerprint >>> 0 });
    const retry = setInterval(hello, options.retryMs ?? 250);
    const timeout = setTimeout(
      () => done(new HandshakeError('timeout', false)),
      options.timeoutMs ?? 15000,
    );
    const unsubscribe = transport.onMessage((from, payload) => {
      if (from !== remotePeer) return;
      const m = decodePeerMessage(payload);
      if (m) onMessage(m, send, done);
    });
    const stop = () => {
      clearInterval(retry);
      clearTimeout(timeout);
    };
    function done(result: Omit<HandshakeResult, 'dispose'> | HandshakeError): void {
      if (settled) return;
      settled = true;
      stop();
      if (result instanceof HandshakeError) {
        unsubscribe();
        reject(result);
      } else {
        resolve({ ...result, dispose: unsubscribe });
      }
    }
    hello();
  });
}

function check(
  m: { version: number; fingerprint: number },
  options: CommonOptions,
): RefuseReason | null {
  if (m.version !== (options.version ?? PROTOCOL_VERSION)) return 'protocol-mismatch';
  if (m.fingerprint !== options.fingerprint >>> 0) return 'content-mismatch';
  return null;
}

/**
 * Host side: waits for the guest's hello, checks protocol version and
 * content fingerprint, and assigns the guest a slot and the match settings.
 * After resolving it keeps answering repeated hellos (a lost welcome must
 * not strand the guest) until `dispose()`.
 */
export function hostHandshake(
  transport: Transport,
  remotePeer: number,
  options: HostOptions,
): Promise<HandshakeResult> {
  const { settings, guestPlayer = 1, hostPlayer = 0 } = options;
  return run(transport, remotePeer, options, (m, send, done) => {
    if (m.t === 'refuse') return done(new HandshakeError(m.reason, true));
    if (m.t !== 'hello') return;
    const problem = check(m, options);
    if (problem) {
      send({ t: 'refuse', reason: problem });
      return done(new HandshakeError(problem, false));
    }
    send({ t: 'welcome', player: guestPlayer, ...settings });
    done({ localPlayer: hostPlayer, settings });
  });
}

/** Guest side: announces itself and waits for the host's welcome. */
export function joinHandshake(
  transport: Transport,
  remotePeer: number,
  options: CommonOptions,
): Promise<HandshakeResult> {
  return run(transport, remotePeer, options, (m, send, done) => {
    if (m.t === 'refuse') return done(new HandshakeError(m.reason, true));
    if (m.t === 'hello') {
      const problem = check(m, options);
      if (problem) {
        send({ t: 'refuse', reason: problem });
        done(new HandshakeError(problem, false));
      }
      return;
    }
    if (m.t === 'welcome') {
      done({
        localPlayer: m.player,
        settings: {
          players: m.players,
          seed: m.seed,
          inputDelay: m.inputDelay,
          ...(m.options ? { options: [...m.options] } : {}),
        },
      });
    }
  });
}
