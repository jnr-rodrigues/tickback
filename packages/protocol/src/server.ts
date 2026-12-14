/**
 * Messages between game clients and the matchmaker (JSON over WebSocket).
 * Versioned separately from the peer protocol: the server and the game can
 * evolve on their own schedules.
 */
export const SERVER_PROTOCOL_VERSION = 1 as const;

/** Biggest message either side accepts, in bytes of JSON. */
export const MAX_SERVER_MESSAGE = 256 * 1024;

/** A player as other players and the dashboard see them. */
export interface PlayerInfo {
  /** Stable player id. */
  readonly id: string;
  /** Display name. */
  readonly name: string;
  /** Rating, rounded (Glicko-2, 1500 for a new player). */
  readonly rating: number;
  /** Rating deviation, rounded: how unsure the rating still is. */
  readonly rd: number;
  /**
   * What the player shows to others (a character id, a skin...), as the game
   * sets it with `look`. Absent until set.
   */
  readonly look?: string;
}

/** A STUN or TURN server for WebRTC, as `RTCIceServer` expects it. */
export interface IceServer {
  /** One or more `stun:`, `turn:` or `turns:` URLs. */
  readonly urls: string | readonly string[];
  /** TURN user name (may embed an expiry). */
  readonly username?: string;
  /** TURN password or HMAC credential. */
  readonly credential?: string;
}

/** Messages a game client sends to the matchmaker. */
export type ClientMessage =
  | {
      readonly t: 'hello';
      readonly v: number;
      /** Game id and build fingerprint: only identical builds are matched. */
      readonly game: string;
      readonly build: number;
      /** A token from an earlier `welcome` keeps the same player and rating. */
      readonly token?: string;
      readonly name?: string;
    }
  | { readonly t: 'queue'; readonly mode: string }
  | { readonly t: 'unqueue' }
  | { readonly t: 'party-create' }
  | { readonly t: 'party-join'; readonly code: string }
  | { readonly t: 'party-leave' }
  /** What this player shows to others (party, ready checks, matches): a short game-defined id. */
  | { readonly t: 'look'; readonly look: string }
  /** Answer to a ready check: accept the found match, or decline it. */
  | { readonly t: 'ready'; readonly check: string; readonly accept: boolean }
  /** Relayed to player `to` of the match (WebRTC offer, answer, candidates...). */
  | { readonly t: 'signal'; readonly match: string; readonly to: number; readonly data: unknown }
  /** The final replay of a match, for verification. */
  | { readonly t: 'result'; readonly match: string; readonly replay: unknown }
  | { readonly t: 'leave-match'; readonly match: string }
  | { readonly t: 'ping' };

/** Why the matchmaker refused a message. */
export type ServerErrorCode =
  | 'bad-message'
  | 'version-mismatch'
  | 'not-ready'
  | 'rate-limited'
  | 'unknown-mode'
  | 'party-too-big'
  | 'party-not-found'
  | 'party-full'
  | 'not-leader'
  | 'busy'
  | 'unknown-match'
  | 'replaced';

/** How a match ended: `verified` result, `forfeit`, `void` (no rating change), a player `left`, or `timeout`. */
export type MatchEndReason = 'verified' | 'void' | 'forfeit' | 'left' | 'timeout';

/** Messages the matchmaker sends to a game client. */
export type ServerMessage =
  | { readonly t: 'welcome'; readonly v: number; readonly token: string; readonly you: PlayerInfo }
  | { readonly t: 'error'; readonly code: ServerErrorCode; readonly message: string }
  | { readonly t: 'queued'; readonly mode: string; readonly since: number }
  | { readonly t: 'unqueued' }
  | {
      readonly t: 'party';
      readonly code: string;
      readonly leader: string;
      readonly members: readonly PlayerInfo[];
    }
  | { readonly t: 'party-left' }
  | {
      readonly t: 'match';
      readonly match: string;
      readonly mode: string;
      readonly seed: number;
      readonly players: readonly PlayerInfo[];
      /** Your index in `players`; player 0 starts the WebRTC connection. */
      readonly you: number;
      /** STUN/TURN servers for this match (TURN credentials expire with it). */
      readonly iceServers?: readonly IceServer[];
    }
  /**
   * A match was found and waits for everyone to accept (only when the server
   * runs ready checks). `match` follows once all accept.
   */
  | {
      readonly t: 'ready-check';
      readonly check: string;
      readonly mode: string;
      readonly players: readonly PlayerInfo[];
      /** Your index in `players`. */
      readonly you: number;
      /** Milliseconds left to answer. */
      readonly expiresIn: number;
    }
  /** Who has accepted so far (indices in the check's `players`). */
  | { readonly t: 'ready-update'; readonly check: string; readonly accepted: readonly number[] }
  /**
   * The check failed: someone declined or time ran out. `requeued` tells
   * whether you are back in the queue (with your place kept) or out of it.
   */
  | {
      readonly t: 'ready-check-ended';
      readonly check: string;
      readonly outcome: 'declined' | 'expired';
      readonly requeued: boolean;
    }
  | { readonly t: 'signal'; readonly match: string; readonly from: number; readonly data: unknown }
  | {
      readonly t: 'match-ended';
      readonly match: string;
      readonly reason: MatchEndReason;
      /** Your rating after the match (only when ratings changed). */
      readonly rating?: PlayerInfo;
      readonly detail?: string;
    }
  | { readonly t: 'pong'; readonly time: number };

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown, max: number): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= max;
const isInt = (v: unknown): v is number => Number.isInteger(v);

/** Validates a parsed JSON value from a client. */
export function isClientMessage(m: unknown): m is ClientMessage {
  if (!isObj(m)) return false;
  switch (m.t) {
    case 'hello':
      return (
        isInt(m.v) &&
        isStr(m.game, 64) &&
        isInt(m.build) &&
        (m.token === undefined || isStr(m.token, 256)) &&
        (m.name === undefined || isStr(m.name, 24))
      );
    case 'queue':
      return isStr(m.mode, 16);
    case 'party-join':
      return isStr(m.code, 16);
    case 'signal':
      return isStr(m.match, 64) && isInt(m.to) && (m.to as number) >= 0 && 'data' in m;
    case 'result':
      return isStr(m.match, 64) && 'replay' in m;
    case 'leave-match':
      return isStr(m.match, 64);
    case 'ready':
      return isStr(m.check, 64) && typeof m.accept === 'boolean';
    case 'look':
      return isStr(m.look, 32);
    case 'unqueue':
    case 'party-create':
    case 'party-leave':
    case 'ping':
      return true;
    default:
      return false;
  }
}

/** Parses one client frame; null when it is not JSON or not a valid message. */
export function parseClientMessage(text: string): ClientMessage | null {
  if (text.length > MAX_SERVER_MESSAGE) return null;
  try {
    const m: unknown = JSON.parse(text);
    return isClientMessage(m) ? m : null;
  } catch {
    return null;
  }
}

const SERVER_TYPES = new Set([
  'welcome',
  'error',
  'queued',
  'unqueued',
  'party',
  'party-left',
  'match',
  'ready-check',
  'ready-update',
  'ready-check-ended',
  'signal',
  'match-ended',
  'pong',
]);

/** Light check for messages from the server (trusted, but versions may differ). */
export function parseServerMessage(text: string): ServerMessage | null {
  try {
    const m: unknown = JSON.parse(text);
    return isObj(m) && typeof m.t === 'string' && SERVER_TYPES.has(m.t)
      ? (m as ServerMessage)
      : null;
  } catch {
    return null;
  }
}
