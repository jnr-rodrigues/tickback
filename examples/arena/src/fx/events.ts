import type { ArenaState } from '../game/rules.js';

/**
 * Visual events, derived by comparing two frames the screen showed. The
 * simulation never emits them, so effects stay out of the rollback state:
 * a rollback may at worst replay or skip a spark, never change the game.
 */
export type FxEvent =
  | { type: 'shot'; player: number; weapon: number; x: number; y: number; aim: number }
  | { type: 'hit'; player: number; x: number; y: number; damage: number }
  | { type: 'block'; player: number; x: number; y: number }
  | { type: 'down'; player: number; x: number; y: number };

/** The few numbers effects compare between frames (all copied, never shared with the state). */
export interface Seen {
  frame: number;
  players: {
    alive: boolean;
    x: number;
    y: number;
    aim: number;
    hp: number;
    weapon: number;
    ammo: number;
    shield: number;
  }[];
}

/** Reads what effects need from a state. `shieldKind` is the shield's ability-kind index (-1 if none). */
export function snapshot(state: Readonly<ArenaState>, shieldKind: number): Seen {
  return {
    frame: state.frame,
    players: state.players.map((p) => ({
      alive: p.respawn === 0,
      x: p.x,
      y: p.y,
      aim: p.aim,
      hp: p.hp,
      weapon: p.weapon,
      ammo: p.ammo[p.weapon] ?? 0,
      shield: p.statuses.reduce((sum, st) => (st.kind === shieldKind ? sum + st.a : sum), 0),
    })),
  };
}

/** Frames further apart than this (a stall, a replay jump) produce no events. */
const MAX_GAP = 30;

export function deriveEvents(prev: Seen | null, next: Seen): FxEvent[] {
  if (!prev || next.frame <= prev.frame || next.frame - prev.frame > MAX_GAP) return [];
  const events: FxEvent[] = [];
  next.players.forEach((p, i) => {
    const before = prev.players[i];
    if (!before) return;
    if (before.alive && !p.alive) {
      events.push({ type: 'down', player: i, x: before.x, y: before.y });
      return;
    }
    if (!before.alive || !p.alive) return;
    if (p.weapon === before.weapon && p.ammo < before.ammo) {
      events.push({ type: 'shot', player: i, weapon: p.weapon, x: p.x, y: p.y, aim: p.aim });
    }
    if (p.hp < before.hp) {
      events.push({ type: 'hit', player: i, x: p.x, y: p.y, damage: before.hp - p.hp });
    } else if (p.shield < before.shield) {
      events.push({ type: 'block', player: i, x: p.x, y: p.y });
    }
  });
  return events;
}
