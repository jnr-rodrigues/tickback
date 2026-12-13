/** Bumped on any wire-incompatible change. Peers refuse mismatched versions. */
export const PROTOCOL_VERSION = 1 as const;

export type PeerMessage =
  | { readonly t: 'hello'; readonly version: number; readonly player: number }
  | { readonly t: 'input'; readonly frame: number; readonly player: number; readonly bits: number }
  | { readonly t: 'checksum'; readonly frame: number; readonly hash: number };

const isUint = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;

export function isPeerMessage(value: unknown): value is PeerMessage {
  if (typeof value !== 'object' || value === null) return false;
  const m = value as Record<string, unknown>;
  switch (m.t) {
    case 'hello':
      return isUint(m.version) && isUint(m.player);
    case 'input':
      return isUint(m.frame) && isUint(m.player) && isUint(m.bits);
    case 'checksum':
      return isUint(m.frame) && isUint(m.hash);
    default:
      return false;
  }
}
