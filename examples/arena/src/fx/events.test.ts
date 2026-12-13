import { describe, expect, it } from 'vitest';
import { trainingYard } from '../game/content.js';
import { encodeInput } from '../game/input.js';
import { cloneArena, createArenaState, hashArena, stepArena } from '../game/rules.js';
import { deriveEvents, snapshot } from './events.js';

const cfg = trainingYard;

describe('visual events', () => {
  it('reports a shot when the magazine goes down', () => {
    const s = createArenaState(cfg, 2);
    const before = snapshot(s, -1);
    stepArena(cfg, s, [encodeInput({ aim: 0, fire: true }), 0]);
    expect(deriveEvents(before, snapshot(s, -1))).toEqual([
      expect.objectContaining({ type: 'shot', player: 0, weapon: 0 }),
    ]);
  });

  it('reports hits, blocks and players going down', () => {
    const s = createArenaState(cfg, 2);
    const before = snapshot(s, 7);
    const victim = s.players[1];
    if (!victim) throw new Error('missing player');
    victim.hp -= 10;
    expect(deriveEvents(before, { ...snapshot(s, 7), frame: 1 })).toEqual([
      expect.objectContaining({ type: 'hit', player: 1, damage: 10 }),
    ]);

    victim.statuses.push({ kind: 7, ttl: 10, a: 30, b: 0 });
    const shielded = snapshot(s, 7);
    (victim.statuses[0] as { a: number }).a = 5;
    expect(deriveEvents(shielded, { ...snapshot(s, 7), frame: 1 })).toEqual([
      expect.objectContaining({ type: 'block', player: 1 }),
    ]);

    victim.respawn = 90;
    expect(deriveEvents(shielded, { ...snapshot(s, 7), frame: 1 })).toEqual([
      expect.objectContaining({ type: 'down', player: 1, x: victim.x }),
    ]);
  });

  it('stays quiet across rollbacks, restarts and long gaps', () => {
    const s = createArenaState(cfg, 2);
    const seen = snapshot(s, -1);
    const back = { ...seen, frame: seen.frame - 1 };
    expect(deriveEvents(seen, back)).toEqual([]);
    expect(deriveEvents(seen, { ...seen, frame: seen.frame + 31 })).toEqual([]);
    expect(deriveEvents(null, seen)).toEqual([]);
  });

  it('never changes the state it reads (effects cannot desync peers)', () => {
    const s = createArenaState(cfg, 2);
    for (let f = 0; f < 120; f++) stepArena(cfg, s, [encodeInput({ aim: f * 300, fire: true }), 0]);
    const copy = cloneArena(s);
    const hash = hashArena(s);
    const seen = snapshot(s, 1);
    seen.players[0] = { ...(seen.players[0] as (typeof seen.players)[0]), hp: -5 };
    deriveEvents(seen, snapshot(s, 1));
    expect(hashArena(s)).toBe(hash);
    expect(s).toEqual(copy);
  });
});
