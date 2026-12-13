const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

/**
 * 32-bit FNV-1a over raw bytes. Cheap enough to run every frame, and
 * integer-only, so it yields the same value in every JS engine.
 */
export function fnv1a(bytes: Uint8Array, seed: number = FNV_OFFSET): number {
  let h = seed >>> 0;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i] as number;
    h = Math.imul(h, FNV_PRIME) >>> 0;
  }
  return h;
}
