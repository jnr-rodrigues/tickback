import { fnv1a } from './hash.js';
import { randomInt } from './random.js';

/**
 * A deliberately tiny world used to prove cross-engine determinism in CI.
 * Integer math only.
 * @internal Not part of the stable API.
 */
export interface SmokeWorld {
  /** Frames stepped so far. */
  frame: number;
  /** Random number generator state. */
  rng: number;
  /** x and y of every entity, interleaved. */
  readonly positions: Int32Array;
}

/** @internal See {@link SmokeWorld}. */
export function createSmokeWorld(seed: number, entities = 32): SmokeWorld {
  return { frame: 0, rng: seed | 0, positions: new Int32Array(entities * 2) };
}

/** @internal See {@link SmokeWorld}. */
export function stepSmokeWorld(world: SmokeWorld): void {
  const p = world.positions;
  for (let i = 0; i < p.length; i++) {
    const r = randomInt(world.rng, 2001);
    world.rng = r.state;
    p[i] = ((p[i] as number) + r.value - 1000) | 0;
  }
  world.frame++;
}

/** @internal See {@link SmokeWorld}. */
export function hashSmokeWorld(world: SmokeWorld): number {
  const header = new Int32Array([world.frame, world.rng]);
  const h = fnv1a(new Uint8Array(header.buffer));
  return fnv1a(new Uint8Array(world.positions.buffer), h);
}

/**
 * Runs `frames` steps of the smoke world from `seed` and returns the final state hash.
 * @internal Used by the cross-browser determinism check; not part of the stable API.
 */
export function runSmoke(seed: number, frames: number): number {
  const world = createSmokeWorld(seed);
  for (let i = 0; i < frames; i++) stepSmokeWorld(world);
  return hashSmokeWorld(world);
}
