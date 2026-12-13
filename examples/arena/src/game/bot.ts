import { fxToFloat } from '@tickback/sim';
import { encodeInput, radiansToAngle } from './input.js';
import type { ArenaState } from './rules.js';

/**
 * A simple opponent. It produces *inputs* from what its peer sees, exactly
 * like a human would, so it is free to use floats and Math.random.
 */
export function botInput(state: Readonly<ArenaState>, me: number): number {
  const self = state.players[me];
  const foe = state.players[1 - me];
  if (!self || !foe) return 0;
  const dx = fxToFloat(foe.x - self.x);
  const dy = fxToFloat(foe.y - self.y);
  const dist = Math.hypot(dx, dy);
  const toFoe = Math.atan2(dy, dx);

  // Keep a comfortable distance and strafe, switching sides every ~2 s.
  const strafe = Math.floor(state.frame / 120) % 2 === 0 ? Math.PI / 2 : -Math.PI / 2;
  const heading = dist > 320 ? toFoe : dist < 180 ? toFoe + Math.PI : toFoe + strafe;
  const mx = Math.cos(heading);
  const my = Math.sin(heading);
  const wobble = (Math.random() - 0.5) * 0.12;

  return encodeInput({
    right: mx > 0.38,
    left: mx < -0.38,
    down: my > 0.38,
    up: my < -0.38,
    fire: foe.respawn === 0 && dist < 520 && Math.random() < 0.35,
    aim: radiansToAngle(toFoe + wobble),
  });
}
