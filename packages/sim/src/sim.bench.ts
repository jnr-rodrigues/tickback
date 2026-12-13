import { fxMul } from './fixed.js';
import { fnv1a } from './hash.js';
import { createSmokeWorld, hashSmokeWorld, stepSmokeWorld } from './smoke.js';
import { fxAtan2, fxSin } from './trig.js';

const bytes = new Uint8Array(64 * 1024).map((_, i) => i & 0xff);
const world = createSmokeWorld(42, 256);
let a = 1;

/** Picked up by scripts/bench.ts. Keys are the benchmark names. */
export const benchmarks: Record<string, () => void> = {
  'sim › fnv1a 64 KiB': () => {
    fnv1a(bytes);
  },
  'sim › smoke step + hash (256 entities)': () => {
    stepSmokeWorld(world);
    hashSmokeWorld(world);
  },
  'sim › fxMul ×1000': () => {
    for (let i = 0; i < 1000; i++) a = fxMul(a | 1, 98304 + i);
  },
  'sim › fxSin + fxAtan2 ×1000': () => {
    for (let i = 0; i < 1000; i++) a = fxAtan2(fxSin(i * 61), 40000 + i);
  },
};
