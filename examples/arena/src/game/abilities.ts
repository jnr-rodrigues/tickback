import { type Fixed, fxDirection, fxMul, Registry } from '@tickback/sim';
import type { AbilityConfig, ArenaConfig } from './config.js';
import type { ArenaState, FieldState, PlayerState, StatusState } from './rules.js';

export interface AbilityContext {
  readonly config: ArenaConfig;
  readonly state: ArenaState;
  readonly player: PlayerState;
  readonly index: number;
  readonly ability: AbilityConfig;
  /** Index of the ability-kind in `abilityKinds`. */
  readonly kind: number;
  /** Movement direction this tick (-1, 0, 1 per axis). */
  readonly move: readonly [number, number];
}

/**
 * Behaviour of one kind of ability. The core knows none of them: the arena
 * registers these, and a bigger game can register more without touching the
 * rules. Every hook is integer-only and works on state, so rollback is free.
 */
export interface AbilityKind {
  readonly id: string;
  /** Uses the ability. Return false to refuse (no charge is spent). */
  activate(ctx: AbilityContext): boolean;
  /** While a status of this kind is on a player: replace their movement this tick. */
  move?(status: StatusState): readonly [Fixed, Fixed] | null;
  /** While a status of this kind is on a player: take some incoming damage. Returns what is left. */
  absorb?(status: StatusState, damage: number): number;
  /** While a field of this kind covers a player: multiply their speed (Q16.16). */
  speedFactor?(field: FieldState): Fixed;
}

/** Throw point: `distance` along the aim, clamped inside the map. */
function aimPoint(ctx: AbilityContext, distance: Fixed): [Fixed, Fixed] {
  const [cx, cy] = fxDirection(ctx.player.aim);
  const x = ctx.player.x + fxMul(cx, distance);
  const y = ctx.player.y + fxMul(cy, distance);
  return [
    Math.max(0, Math.min(ctx.config.width, x)) | 0,
    Math.max(0, Math.min(ctx.config.height, y)) | 0,
  ];
}

function addField(ctx: AbilityContext, factor: Fixed): void {
  const [x, y] = aimPoint(ctx, ctx.ability.amount);
  ctx.state.fields.push({
    kind: ctx.kind,
    owner: ctx.index,
    x,
    y,
    radius: ctx.ability.radius,
    ttl: ctx.ability.durationTicks,
    factor,
  });
}

export const abilityKinds = new Registry<AbilityKind>('ability kind');

/** A burst of speed: in the movement direction, or along the aim when standing still. `speed` = units/tick. */
abilityKinds.register({
  id: 'dash',
  activate(ctx) {
    const [mx, my] = ctx.move;
    const [dx, dy] = mx !== 0 || my !== 0 ? fxDirectionOf(mx, my) : fxDirection(ctx.player.aim);
    ctx.player.statuses.push({
      kind: ctx.kind,
      ttl: ctx.ability.durationTicks,
      a: fxMul(dx, ctx.ability.speed),
      b: fxMul(dy, ctx.ability.speed),
    });
    return true;
  },
  move: (status) => [status.a, status.b],
});

/** Absorbs up to `amount` damage for the duration. */
abilityKinds.register({
  id: 'shield',
  activate(ctx) {
    ctx.player.statuses.push({
      kind: ctx.kind,
      ttl: ctx.ability.durationTicks,
      a: ctx.ability.amount >> 16,
      b: 0,
    });
    return true;
  },
  absorb(status, damage) {
    const taken = Math.min(status.a, damage);
    status.a -= taken;
    if (status.a === 0) status.ttl = 0;
    return damage - taken;
  },
});

/** A cloud thrown `amount` units along the aim. Blocks sight only: a renderer matter (see the README on P2P limits). */
abilityKinds.register({
  id: 'smoke',
  activate(ctx) {
    addField(ctx, 1 << 16);
    return true;
  },
});

/** A patch thrown `amount` units along the aim; players inside move at `speed`× (e.g. 0.5). */
abilityKinds.register({
  id: 'slow-field',
  activate(ctx) {
    addField(ctx, ctx.ability.speed);
    return true;
  },
  speedFactor: (field) => field.factor,
});

abilityKinds.freeze();

/** Unit direction for an 8-way movement input. */
function fxDirectionOf(mx: number, my: number): readonly [Fixed, Fixed] {
  const DIAGONAL = 46341; // 1/√2 in Q16.16
  if (mx !== 0 && my !== 0) return [mx * DIAGONAL, my * DIAGONAL];
  return [mx << 16, my << 16];
}

/** Is (x, y) inside the field's circle? Bounding-box first keeps every product exact. */
export function inField(f: FieldState, x: Fixed, y: Fixed): boolean {
  const dx = x - f.x;
  const dy = y - f.y;
  if (dx > f.radius || dx < -f.radius || dy > f.radius || dy < -f.radius) return false;
  return dx * dx + dy * dy <= f.radius * f.radius;
}
