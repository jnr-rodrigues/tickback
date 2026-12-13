/** Bumped on any wire-incompatible change. Peers refuse mismatched versions. */
export const PROTOCOL_VERSION = 2 as const;

export type PeerMessage =
  | { readonly t: 'hello'; readonly version: number; readonly player: number }
  /** Inputs of `player` for frames start, start+1, ... (sent redundantly to survive loss). */
  | {
      readonly t: 'inputs';
      readonly player: number;
      readonly start: number;
      readonly bits: readonly number[];
    }
  /** Hash of the confirmed state at the start of `frame`. */
  | { readonly t: 'checksum'; readonly frame: number; readonly hash: number }
  | { readonly t: 'ping'; readonly time: number }
  | { readonly t: 'pong'; readonly time: number };

const isUint = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;
const isUint32 = (v: unknown): v is number => isUint(v) && (v as number) <= 0xffffffff;
const MAX_INPUTS_PER_MESSAGE = 64;

export function isPeerMessage(value: unknown): value is PeerMessage {
  if (typeof value !== 'object' || value === null) return false;
  const m = value as Record<string, unknown>;
  switch (m.t) {
    case 'hello':
      return isUint(m.version) && isUint(m.player);
    case 'inputs':
      return (
        isUint(m.player) &&
        isUint(m.start) &&
        Array.isArray(m.bits) &&
        m.bits.length > 0 &&
        m.bits.length <= MAX_INPUTS_PER_MESSAGE &&
        m.bits.every(isUint32)
      );
    case 'checksum':
      return isUint(m.frame) && isUint32(m.hash);
    case 'ping':
    case 'pong':
      return typeof m.time === 'number' && Number.isFinite(m.time);
    default:
      return false;
  }
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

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
