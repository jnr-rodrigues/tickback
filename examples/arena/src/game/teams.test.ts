import { runSyncTest } from '@tickback/netcode';
import { fx } from '@tickback/sim';
import { describe, expect, it } from 'vitest';
import { arenaFor, arenas, trainingYard } from './content.js';
import {
  arenaGame,
  createArenaState,
  type PlayerState,
  stepArena,
  teamOf,
  teamScore,
} from './rules.js';
import { scenarioInput } from './scenario.js';

const cfg = trainingYard;
const idle = (n: number) => Array(n).fill(0) as number[];

describe('teams', () => {
  it('splits players in halves: the matchmaker’s order', () => {
    expect([0, 1, 2, 3].map((p) => teamOf(p, 4))).toEqual([0, 0, 1, 1]);
    expect([0, 1, 2, 3, 4, 5].map((p) => teamOf(p, 6))).toEqual([0, 0, 0, 1, 1, 1]);
    expect([0, 1].map((p) => teamOf(p, 2))).toEqual([0, 1]);
  });

  it('spawns each team on its own side, on distinct points', () => {
    for (const arena of arenas) {
      const s = createArenaState(arena, 6);
      const points = s.players.map((p) => `${p.x},${p.y}`);
      expect(new Set(points).size).toBe(6);
      // In 1v1 the first two spawns, as before teams existed.
      const duel = createArenaState(arena, 2);
      expect(duel.players.map((p) => [p.x, p.y])).toEqual(
        arena.spawns.slice(0, 2).map(([x, y]) => [x, y]),
      );
    }
  });

  it('bullets pass through teammates and hit enemies', () => {
    const s = createArenaState(cfg, 4);
    const [p0, p1, p2] = s.players as [PlayerState, PlayerState, PlayerState, PlayerState];
    const shoot = (target: PlayerState) => {
      s.bullets.push({
        x: target.x - fx(30),
        y: target.y,
        vx: fx(20),
        vy: 0,
        owner: 0,
        ttl: 5,
        damage: 10,
        weapon: 0,
      });
      stepArena(cfg, s, idle(4));
    };
    const hp = p1.hp;
    shoot(p1); // teammate
    expect(p1.hp).toBe(hp);
    shoot(p2); // enemy
    expect(p2.hp).toBe(hp - 10);
    expect(p0.score).toBe(0);
  });

  it('the kill target counts per team, and the winning team freezes the match', () => {
    const ranked = arenaFor(0, 3);
    const s = createArenaState(ranked, 4);
    const kill = (owner: number, victim: number) => {
      const v = s.players[victim] as PlayerState;
      v.hp = 1;
      s.bullets.push({
        x: v.x - fx(30),
        y: v.y,
        vx: fx(20),
        vy: 0,
        owner,
        ttl: 5,
        damage: 10,
        weapon: 0,
      });
      stepArena(ranked, s, idle(4));
    };
    kill(0, 2);
    kill(1, 3);
    expect(teamScore(s, 0)).toBe(2);
    expect(s.winner).toBe(-1);
    kill(2, 0); // team 1 scores once
    for (let i = 0; i < ranked.respawnTicks + 1; i++) stepArena(ranked, s, idle(4));
    kill(1, 2);
    expect(s.winner).toBe(0);
    const frozen = JSON.stringify(s.players);
    stepArena(ranked, s, [1, 1, 1, 1]);
    expect(JSON.stringify(s.players)).toBe(frozen);
  });

  it.each([4, 6])('%i players survive forced rollbacks on every map', (players) => {
    for (const arena of arenas) {
      const result = runSyncTest(
        arenaGame(arena, players),
        createArenaState(arena, players, 7),
        (f) => Array.from({ length: players }, (_, p) => scenarioInput(p, f)),
        400,
        8,
      );
      expect(result.ok, arena.mapId).toBe(true);
    }
  });
});
