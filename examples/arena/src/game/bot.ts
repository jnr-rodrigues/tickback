import { fxToFloat } from '@tickback/sim';
import type { ArenaConfig } from './config.js';
import { encodeInput, radiansToAngle } from './input.js';
import { type ArenaState, teamOf } from './rules.js';

/**
 * A simple opponent. It produces *inputs* from what its peer sees, exactly
 * like a human would, so it is free to use floats and Math.random.
 */
export function botInput(state: Readonly<ArenaState>, me: number, config: ArenaConfig): number {
  const self = state.players[me];
  const n = state.players.length;
  // Aim at the nearest enemy that is alive (or the nearest one, if all are down).
  let foe: (typeof state.players)[number] | undefined;
  let best = Number.POSITIVE_INFINITY;
  state.players.forEach((p, i) => {
    if (!self || teamOf(i, n) === teamOf(me, n)) return;
    const d =
      Math.hypot(fxToFloat(p.x - self.x), fxToFloat(p.y - self.y)) + (p.respawn > 0 ? 1e6 : 0);
    if (d < best) {
      best = d;
      foe = p;
    }
  });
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

  // Pick a weapon for the range: close → many pellets, far → fast bullets.
  const slot = (id: string) => config.weapons.findIndex((w) => w.id === id);
  const preferred =
    dist < 150 ? slot('scattergun') : dist > 380 ? slot('long-rifle') : slot('compact-smg');

  // Second character if there is one, so the bot does not mirror the player; abilities now and then.
  const character = config.characters.length > 1 ? 1 : 0;
  const abilities = [
    state.frame % 97 === me * 7 && dist < 300,
    state.frame % 151 === me * 11 && dist < 260,
  ];

  return encodeInput({
    character,
    abilities,
    ...(preferred >= 0 && preferred !== self.weapon && state.frame % 30 === me
      ? { weapon: preferred }
      : {}),
    right: mx > 0.38,
    left: mx < -0.38,
    down: my > 0.38,
    up: my < -0.38,
    fire: foe.respawn === 0 && dist < 520 && Math.random() < 0.35,
    aim: radiansToAngle(toFoe + wobble),
  });
}
