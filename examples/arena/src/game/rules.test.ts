import { runSyncTest } from '@tickback/netcode';
import { fx, fxFromFloat, fxMul } from '@tickback/sim';
import { describe, expect, it } from 'vitest';
import { trainingYard } from './content.js';
import { BUTTON, encodeInput } from './input.js';
import {
  arenaGame,
  cloneArena,
  createArenaState,
  hashArena,
  stepArena,
  terrainSpeed,
} from './rules.js';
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

  it('sand slows movement down', () => {
    expect(terrainSpeed(cfg, fx(400), fx(250))).toBe(fxFromFloat(0.55));
    expect(terrainSpeed(cfg, fx(80), fx(400))).toBe(fx(1));
    const s = createArenaState(cfg, 2);
    const p = s.players[0];
    if (!p) throw new Error('missing player');
    p.x = fx(330);
    p.y = fx(250);
    stepArena(cfg, s, [encodeInput({ right: true, aim: 0 }), 0]);
    expect(p.x - fx(330)).toBe(fxMul(cfg.playerSpeed, fxFromFloat(0.55)));
  });

  it('bullets cannot tunnel through a target between two steps', () => {
    const s = createArenaState(cfg, 2);
    const [shooter, target] = s.players;
    if (!shooter || !target) throw new Error('missing players');
    shooter.x = fx(450);
    shooter.y = fx(250);
    target.x = fx(480);
    target.y = fx(250);
    // A bullet 1 unit before the target's near edge, moving 40 units per step.
    s.bullets.push({ x: fx(465), y: fx(250), vx: fx(40), vy: 0, owner: 0, ttl: 10 });
    stepArena(cfg, s, [0, 0]);
    expect(target.hp).toBe(cfg.maxHp - cfg.weapon.damage);
    expect(s.bullets).toHaveLength(0);
  });

  it('walls stop bullets even when they would skip over them', () => {
    const s = createArenaState(cfg, 2);
    // Wall spans x 372..428. A bullet at x=360 moving 80/step would land past it.
    s.bullets.push({ x: fx(360), y: fx(100), vx: fx(80), vy: 0, owner: 0, ttl: 10 });
    stepArena(cfg, s, [0, 0]);
    expect(s.bullets).toHaveLength(0);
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
