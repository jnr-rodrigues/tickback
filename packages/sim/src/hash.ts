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

/**
 * FNV-1a over the little-endian bytes of 32-bit words. Same result as
 * `fnv1a` on a little-endian byte view, but independent of the platform's
 * byte order and without allocating a byte view.
 */
export function fnv1aWords(words: Int32Array | Uint32Array, seed: number = FNV_OFFSET): number {
  let h = seed >>> 0;
  for (let i = 0; i < words.length; i++) {
    const w = words[i] as number;
    h = Math.imul(h ^ (w & 0xff), FNV_PRIME);
    h = Math.imul(h ^ ((w >>> 8) & 0xff), FNV_PRIME);
    h = Math.imul(h ^ ((w >>> 16) & 0xff), FNV_PRIME);
    h = Math.imul(h ^ (w >>> 24), FNV_PRIME);
  }
  return h >>> 0;
}

/** Hash of a string (e.g. content ids), via its UTF-8 bytes. */
export const fnv1aString = (text: string, seed: number = FNV_OFFSET): number =>
  fnv1a(new TextEncoder().encode(text), seed);
