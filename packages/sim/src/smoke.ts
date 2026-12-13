import { fnv1a } from './hash.js';
import { randomInt } from './random.js';

/**
 * A deliberately tiny world used to prove cross-engine determinism in CI
 * before the real simulation lands (v0.1). Integer math only.
 */
export interface SmokeWorld {
  frame: number;
  rng: number;
  readonly positions: Int32Array;
}

export function createSmokeWorld(seed: number, entities = 32): SmokeWorld {
  return { frame: 0, rng: seed | 0, positions: new Int32Array(entities * 2) };
}

export function stepSmokeWorld(world: SmokeWorld): void {
  const p = world.positions;
  for (let i = 0; i < p.length; i++) {
    const r = randomInt(world.rng, 2001);
    world.rng = r.state;
    p[i] = ((p[i] as number) + r.value - 1000) | 0;
  }
  world.frame++;
}

export function hashSmokeWorld(world: SmokeWorld): number {
  const header = new Int32Array([world.frame, world.rng]);
  const h = fnv1a(new Uint8Array(header.buffer));
  return fnv1a(new Uint8Array(world.positions.buffer), h);
}

/** Runs `frames` steps from `seed` and returns the final state hash. */
export function runSmoke(seed: number, frames: number): number {
  const world = createSmokeWorld(seed);
  for (let i = 0; i < frames; i++) stepSmokeWorld(world);
  return hashSmokeWorld(world);
}
