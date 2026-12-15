import {
  decodePeerMessage,
  encodePeerMessage,
  type PeerMessage,
  PROTOCOL_VERSION,
  type RefuseReason,
} from '@tickback/protocol';
import { fnv1aWords } from '@tickback/sim';
import type { Transport } from './transport.js';

/** What every player of a match must agree on before the first frame. */
export interface MatchSettings {
  /** Number of players. */
  readonly players: number;
  /** Seed of the game's random number generator. */
  readonly seed: number;
  /** Frames of input delay every player uses. */
  readonly inputDelay: number;
  /** Game-defined options the host picked (map, mode...), as small integers. */
  readonly options?: readonly number[];
}

/** Outcome of a successful handshake. */
export interface HandshakeResult {
  /** The slot this side plays. */
  readonly localPlayer: number;
  /** The settings both sides agreed on. */
  readonly settings: MatchSettings;
  /** Stops answering late handshake messages (the host keeps answering until then). */
  dispose(): void;
}

/** Why a handshake failed: a reason sent by the other side, or `timeout`. */
export type HandshakeFailure = RefuseReason | 'timeout';

const MESSAGES: Record<HandshakeFailure, string> = {
  'protocol-mismatch':
    'The other player runs a different version of the game. Both need to reload the page.',
  'input-mismatch':
    'The other player runs a version of the game that reads different input. Both need to reload the page.',
  'content-mismatch': 'The other player has different game content (maps, weapons or rules).',
  'settings-mismatch':
    'The other player was given different match settings. Try finding a match again.',
  'match-full': 'This match already has all its players.',
  left: 'The other player left.',
  timeout: 'Could not reach the other player.',
};

/** A failed handshake, with a message ready to show to the player. */
export class HandshakeError extends Error {
  /** Why it failed. */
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

/** Options shared by every handshake; also the options of {@link joinHandshake}. */
export interface HandshakeOptions {
  /** Identifies the game content and rules; peers must match exactly. */
  readonly fingerprint: number;
  /** Gives up with `timeout` after this long (default 15 s). */
  readonly timeoutMs?: number;
  /** How often hello is resent while waiting (the channel is lossy). */
  readonly retryMs?: number;
  /** Protocol version to announce (tests use it to simulate old clients). */
  readonly version?: number;
  /** The game's `inputWords` (default 1); peers must agree. */
  readonly inputWords?: number;
  /** Pre-arranged settings digest to announce and check (see `settingsDigest`). */
  readonly settingsDigest?: number;
}

/** Options for {@link hostHandshake}. */
export interface HostOptions extends HandshakeOptions {
  /** The settings the host decides and sends to the guest. */
  readonly settings: MatchSettings;
  /** Slot given to the guest. Default 1. */
  readonly guestPlayer?: number;
  /** Slot of the host. Default 0. */
  readonly hostPlayer?: number;
}

function run(
  transport: Transport,
  remotePeer: number,
  options: HandshakeOptions,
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
    const hello = () =>
      send({
        t: 'hello',
        version,
        fingerprint: options.fingerprint >>> 0,
        inputWords: options.inputWords ?? 1,
        ...(options.settingsDigest === undefined ? {} : { settings: options.settingsDigest >>> 0 }),
      });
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
  m: { version: number; fingerprint: number; inputWords?: number; settings?: number },
  options: HandshakeOptions,
): RefuseReason | null {
  if (m.version !== (options.version ?? PROTOCOL_VERSION)) return 'protocol-mismatch';
  if ((m.inputWords ?? 1) !== (options.inputWords ?? 1)) return 'input-mismatch';
  if (m.fingerprint !== options.fingerprint >>> 0) return 'content-mismatch';
  if (options.settingsDigest !== undefined && m.settings !== options.settingsDigest >>> 0) {
    return 'settings-mismatch';
  }
  return null;
}

/** A digest of match settings, for peers that were each told the settings by a matchmaker. */
export function settingsDigest(settings: MatchSettings): number {
  return fnv1aWords(
    Int32Array.from([
      settings.players,
      settings.seed,
      settings.inputDelay,
      ...(settings.options ?? []),
    ]),
  );
}

/** Options for {@link peerHandshake}. */
export interface PeerOptions extends Omit<HandshakeOptions, 'settingsDigest'> {
  /** The settings every player was given, and this player's slot in them. */
  readonly settings: MatchSettings;
  /** This player's slot, as the matchmaker assigned it. */
  readonly localPlayer: number;
}

/**
 * Symmetric handshake for a match arranged elsewhere (a matchmaker already
 * told everyone the players, seed and options). Each pair of players runs
 * it over their link: both announce version, content and a digest of the
 * settings, and both refuse on any difference. After resolving it keeps
 * answering hellos until `dispose()`, so a lost hello never strands the
 * other side.
 */
export function peerHandshake(
  transport: Transport,
  remotePeer: number,
  options: PeerOptions,
): Promise<HandshakeResult> {
  const digest = settingsDigest(options.settings);
  const common: HandshakeOptions = { ...options, settingsDigest: digest };
  return run(transport, remotePeer, common, (m, send, done) => {
    if (m.t === 'refuse') return done(new HandshakeError(m.reason, true));
    if (m.t !== 'hello') return;
    const problem = check(m, common);
    if (problem) {
      send({ t: 'refuse', reason: problem });
      return done(new HandshakeError(problem, false));
    }
    // The remote may not have heard us yet: answer its hello (but never an answer).
    if (!m.ack) {
      send({
        t: 'hello',
        version: options.version ?? PROTOCOL_VERSION,
        fingerprint: options.fingerprint >>> 0,
        inputWords: options.inputWords ?? 1,
        settings: digest,
        ack: true,
      });
    }
    done({ localPlayer: options.localPlayer, settings: options.settings });
  });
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
  options: HandshakeOptions,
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
