import { runSyncTest } from '@tickback/netcode';
import { fx } from '@tickback/sim';
import { describe, expect, it } from 'vitest';
import { trainingYard } from './content.js';
import { BUTTON, encodeInput } from './input.js';
import { arenaGame, cloneArena, createArenaState, hashArena, stepArena } from './rules.js';
import { runScenario, scenarioInput } from './scenario.js';
import { SCENARIO_FRAMES, SCENARIO_GOLDEN_HASH } from './scenario-golden.js';

const cfg = trainingYard;

describe('arena rules', () => {
  it('spawns players at the map spawns with full health and ammo', () => {
    const s = createArenaState(cfg, 2);
    expect(s.players[0]).toMatchObject({ x: fx(80), y: fx(400), hp: 100, ammo: 12 });
    expect(s.players[1]).toMatchObject({ x: fx(720), y: fx(100) });
  });

  it('moves, and walls block movement', () => {
    const s = createArenaState(cfg, 2);
    const right = encodeInput({ right: true, aim: 0 });
    for (let i = 0; i < 400; i++) stepArena(cfg, s, [right, 0]);
    // Walking right along y=400 runs into the wall spanning x 372..428, y 336..460.
    expect(s.players[0]?.x).toBe(fx(372 - 12));
    const up = encodeInput({ up: true, aim: 0 });
    for (let i = 0; i < 400; i++) stepArena(cfg, s, [up, 0]);
    expect(s.players[0]?.y).toBe(fx(12)); // only touching the wall: free to walk up to the top edge
    for (let i = 0; i < 400; i++) stepArena(cfg, s, [right, 0]);
    expect(s.players[0]?.x).toBe(fx(800 - 12)); // then reaches the arena's right edge
  });

  it('fires, spends ammo and reloads', () => {
    const s = createArenaState(cfg, 2);
    const fire = encodeInput({ fire: true, aim: 0 });
    for (let i = 0; i < 12 * cfg.weapon.fireIntervalTicks; i++) stepArena(cfg, s, [fire, 0]);
    expect(s.players[0]?.ammo).toBe(0);
    expect(s.players[0]?.reload).toBeGreaterThan(0);
    for (let i = 0; i < cfg.weapon.reloadTicks; i++) stepArena(cfg, s, [0, 0]);
    expect(s.players[0]?.ammo).toBe(12);
  });

  it('manual reload refills a partial magazine', () => {
    const s = createArenaState(cfg, 2);
    stepArena(cfg, s, [encodeInput({ fire: true, aim: 0 }), 0]);
    stepArena(cfg, s, [BUTTON.reload, 0]);
    expect(s.players[0]?.reload).toBe(cfg.weapon.reloadTicks);
  });

  it('bullets damage, kill, score and respawn', () => {
    const s = createArenaState(cfg, 2);
    // Put the target right in front of the shooter.
    const target = s.players[1];
    const shooter = s.players[0];
    if (!target || !shooter) throw new Error('missing players');
    target.x = shooter.x + fx(60);
    target.y = shooter.y;
    const fire = encodeInput({ fire: true, aim: 0 });
    for (let i = 0; i < 200 && s.players[0]?.score === 0; i++) stepArena(cfg, s, [fire, 0]);
    expect(s.players[0]?.score).toBe(1);
    expect(s.players[1]?.respawn).toBeGreaterThan(0);
    for (let i = 0; i < cfg.respawnTicks; i++) stepArena(cfg, s, [0, 0]);
    expect(s.players[1]).toMatchObject({ respawn: 0, hp: 100, x: fx(720), y: fx(100) });
  });

  it('clone is deep and hash covers the whole state', () => {
    const s = createArenaState(cfg, 2);
    stepArena(cfg, s, [encodeInput({ fire: true, aim: 1000 }), 0]);
    const c = cloneArena(s);
    expect(hashArena(c)).toBe(hashArena(s));
    (c.bullets[0] as { x: number }).x += 1;
    expect(hashArena(c)).not.toBe(hashArena(s));
    expect(s.bullets[0]?.x).not.toBe(c.bullets[0]?.x);
  });

  it('survives forced rollbacks (sync test)', () => {
    const game = arenaGame(cfg, 2);
    const result = runSyncTest(
      game,
      createArenaState(cfg, 2, 0x5eed),
      (f) => [scenarioInput(0, f), scenarioInput(1, f)],
      900,
      8,
    );
    expect(result.ok).toBe(true);
  });

  it('matches the golden hash shared with the cross-browser check', () => {
    expect(runScenario(SCENARIO_FRAMES)).toBe(SCENARIO_GOLDEN_HASH);
  });
});
