import { fxMul } from './fixed.js';
import { fnv1a } from './hash.js';
import { createSmokeWorld, hashSmokeWorld, stepSmokeWorld } from './smoke.js';
import { fxAtan2, fxSin } from './trig.js';
import { defineComponent, World } from './world.js';

// A "typical arena" world: 256 slots, 13 int32 fields per entity (~16 KiB).
const arena = new World({
  capacity: 256,
  components: [
    defineComponent('position', ['x', 'y']),
    defineComponent('velocity', ['vx', 'vy']),
    defineComponent('player', ['hp', 'ammo', 'reload', 'cooldown', 'aim', 'respawn', 'score']),
    defineComponent('bullet', ['owner', 'ttl']),
  ],
});
for (let i = 0; i < 200; i++) arena.create();
const arenaSnapshot = arena.clone();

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
  'sim › World.hash, 256-slot arena (goal < 0.1 ms)': () => {
    arena.hash();
  },
  'sim › World snapshot restore (copyFrom)': () => {
    arena.copyFrom(arenaSnapshot);
  },
  'sim › fxMul ×1000': () => {
    for (let i = 0; i < 1000; i++) a = fxMul(a | 1, 98304 + i);
  },
  'sim › fxSin + fxAtan2 ×1000': () => {
    for (let i = 0; i < 1000; i++) a = fxAtan2(fxSin(i * 61), 40000 + i);
  },
};
