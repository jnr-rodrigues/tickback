/** Bumped on any wire-incompatible change. Peers refuse mismatched versions. */
export const PROTOCOL_VERSION = 6 as const;

/** Most 32-bit words a player's input may have per frame. */
export const MAX_INPUT_WORDS = 16;

/** Messages between peers during a match (handshake, inputs, pings). */
export type PeerMessage =
  /** First message on a new connection, from both sides. */
  | {
      readonly t: 'hello';
      readonly version: number;
      readonly fingerprint: number;
      /**
       * 32-bit words in one player's input per frame; peers must agree.
       * Absent means 1, so a hello from an older build still parses and is
       * refused for its version, with a clear reason, on both sides.
       */
      readonly inputWords?: number;
      /** Digest of pre-arranged match settings (matchmaker matches only). */
      readonly settings?: number;
      /** This hello answers another one: never answer it back. */
      readonly ack?: boolean;
    }
  /** Host → guest: accepted; here are your slot and the match settings. */
  | {
      readonly t: 'welcome';
      readonly player: number;
      readonly players: number;
      readonly seed: number;
      readonly inputDelay: number;
      /** Game-defined match options (map, mode...), as small integers. */
      readonly options?: readonly number[];
    }
  /** Either side: the match cannot start (or goes on no longer). */
  | { readonly t: 'refuse'; readonly reason: RefuseReason }
  /**
   * Inputs of `player` for frames start, start+1, ... (sent redundantly to
   * survive loss): the game's input words per frame, frame after frame.
   */
  | {
      readonly t: 'inputs';
      readonly player: number;
      readonly start: number;
      readonly bits: readonly number[];
      /** Sender's frame advantage over the receiver, for time sync. */
      readonly advantage?: number;
      /**
       * Last frame up to which the sender has every input of the receiver's
       * player: the receiver resends what comes after (recovery from outages).
       */
      readonly ack?: number;
    }
  /** Hash of the confirmed state at the start of `frame`. */
  | { readonly t: 'checksum'; readonly frame: number; readonly hash: number }
  | { readonly t: 'ping'; readonly time: number }
  | { readonly t: 'pong'; readonly time: number }
  /**
   * Spectator → host. Without `next`, asks to watch (the host answers
   * `watching` or `refuse`); with it, acknowledges every frame before `next`.
   */
  | {
      readonly t: 'watch';
      readonly version: number;
      readonly fingerprint: number;
      readonly inputWords?: number;
      readonly next?: number;
    }
  /** Host → spectator: accepted; the settings of the match being watched. */
  | {
      readonly t: 'watching';
      readonly players: number;
      readonly seed: number;
      readonly inputDelay: number;
      readonly options?: readonly number[];
    }
  /**
   * Host → spectator: confirmed inputs from frame `start`, every player's
   * input words frame after frame, and the host's checksums of frames in
   * (start, start + frames].
   */
  | {
      readonly t: 'frames';
      readonly start: number;
      readonly words: readonly number[];
      readonly checksums?: readonly (readonly [number, number])[];
    };

/** Why a peer refused the handshake. */
export type RefuseReason =
  | 'protocol-mismatch'
  | 'input-mismatch'
  | 'content-mismatch'
  | 'settings-mismatch'
  | 'match-full'
  | 'left';

const REFUSE_REASONS: readonly string[] = [
  'protocol-mismatch',
  'input-mismatch',
  'content-mismatch',
  'settings-mismatch',
  'match-full',
  'left',
];

const isUint = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;
const isUint32 = (v: unknown): v is number => isUint(v) && (v as number) <= 0xffffffff;
/** Most input words one `inputs` message may carry (frames × words per frame). */
export const MAX_INPUTS_PER_MESSAGE = 256;
const MAX_OPTIONS = 16;
/** Most checksums one `frames` message may carry. */
const MAX_FRAME_CHECKSUMS = 16;

/** Match options: absent, or up to 16 int32 values. */
export const isOptions = (v: unknown): boolean =>
  v === undefined ||
  (Array.isArray(v) &&
    v.length <= MAX_OPTIONS &&
    v.every((x) => Number.isInteger(x) && Math.abs(x) <= 0x7fffffff));

/** Validates a decoded value as a {@link PeerMessage}; the peer on the other side is never trusted. */
export function isPeerMessage(value: unknown): value is PeerMessage {
  if (typeof value !== 'object' || value === null) return false;
  const m = value as Record<string, unknown>;
  switch (m.t) {
    case 'hello':
      return (
        isUint(m.version) &&
        isUint32(m.fingerprint) &&
        (m.inputWords === undefined ||
          (isUint(m.inputWords) && m.inputWords >= 1 && m.inputWords <= MAX_INPUT_WORDS)) &&
        (m.settings === undefined || isUint32(m.settings)) &&
        (m.ack === undefined || typeof m.ack === 'boolean')
      );
    case 'welcome':
      return (
        isUint(m.player) &&
        isUint(m.players) &&
        m.players >= 2 &&
        m.player < m.players &&
        Number.isInteger(m.seed) &&
        isUint(m.inputDelay) &&
        m.inputDelay <= 16 &&
        isOptions(m.options)
      );
    case 'refuse':
      return typeof m.reason === 'string' && REFUSE_REASONS.includes(m.reason);
    case 'inputs':
      return (
        isUint(m.player) &&
        isUint(m.start) &&
        Array.isArray(m.bits) &&
        m.bits.length > 0 &&
        m.bits.length <= MAX_INPUTS_PER_MESSAGE &&
        m.bits.every(isUint32) &&
        (m.advantage === undefined ||
          (Number.isInteger(m.advantage) && Math.abs(m.advantage as number) < 1024)) &&
        (m.ack === undefined || isUint(m.ack))
      );
    case 'checksum':
      return isUint(m.frame) && isUint32(m.hash);
    case 'ping':
    case 'pong':
      return typeof m.time === 'number' && Number.isFinite(m.time);
    case 'watch':
      return (
        isUint(m.version) &&
        isUint32(m.fingerprint) &&
        (m.inputWords === undefined ||
          (isUint(m.inputWords) && m.inputWords >= 1 && m.inputWords <= MAX_INPUT_WORDS)) &&
        (m.next === undefined || isUint(m.next))
      );
    case 'watching':
      return (
        isUint(m.players) &&
        m.players >= 1 &&
        Number.isInteger(m.seed) &&
        isUint(m.inputDelay) &&
        m.inputDelay <= 16 &&
        isOptions(m.options)
      );
    case 'frames':
      return (
        isUint(m.start) &&
        Array.isArray(m.words) &&
        m.words.length > 0 &&
        m.words.length <= MAX_INPUTS_PER_MESSAGE &&
        m.words.every(isUint32) &&
        (m.checksums === undefined ||
          (Array.isArray(m.checksums) &&
            m.checksums.length <= MAX_FRAME_CHECKSUMS &&
            m.checksums.every(
              (c) => Array.isArray(c) && c.length === 2 && isUint(c[0]) && isUint32(c[1]),
            )))
      );
    default:
      return false;
  }
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Encodes a peer message as bytes for a data channel. */
export const encodePeerMessage = (message: PeerMessage): Uint8Array =>
  encoder.encode(JSON.stringify(message));

/** Decodes and validates a message; returns `null` for anything malformed. */
export function decodePeerMessage(bytes: Uint8Array): PeerMessage | null {
  try {
    const value: unknown = JSON.parse(decoder.decode(bytes));
    return isPeerMessage(value) ? value : null;
  } catch {
    return null;
  }
}

export {
  decodeRuns,
  encodeRuns,
  type InputRun,
  parseReplay,
  REPLAY_FORMAT,
  REPLAY_VERSION,
  type Replay,
  ReplayError,
  replayMatchesBuild,
} from './replay.js';
export {
  type ClientMessage,
  type IceServer,
  isClientMessage,
  MAX_SERVER_MESSAGE,
  type MatchEndReason,
  type PlayerInfo,
  parseClientMessage,
  parseServerMessage,
  SERVER_PROTOCOL_VERSION,
  type ServerErrorCode,
  type ServerMessage,
} from './server.js';
