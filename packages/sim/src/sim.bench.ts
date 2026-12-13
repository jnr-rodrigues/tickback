import { fnv1a } from './hash.js';
import { createSmokeWorld, hashSmokeWorld, stepSmokeWorld } from './smoke.js';

const bytes = new Uint8Array(64 * 1024).map((_, i) => i & 0xff);
const world = createSmokeWorld(42, 256);

/** Picked up by scripts/bench.ts. Keys are the benchmark names. */
export const benchmarks: Record<string, () => void> = {
  'sim › fnv1a 64 KiB': () => {
    fnv1a(bytes);
  },
  'sim › smoke step + hash (256 entities)': () => {
    stepSmokeWorld(world);
    hashSmokeWorld(world);
  },
};
