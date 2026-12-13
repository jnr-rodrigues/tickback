import { runSyncTest } from '@tickback/netcode';
import { fx } from '@tickback/sim';
import { describe, expect, it } from 'vitest';
import {
  createState,
  DOWN,
  deflect,
  FIELD_H,
  FIELD_W,
  hashState,
  PADDLE_H,
  PADDLE_X,
  POINTS_TO_WIN,
  step,
  UP,
} from './game.js';
import { runScenarioState, scenarioInputs } from './scenario.js';
import { SCENARIO_FRAMES, SCENARIO_GOLDEN_HASH } from './scenario-golden.js';

const run = (s: ReturnType<typeof createState>, frames: number, inputs = [0, 0]) => {
  for (let i = 0; i < frames; i++) step(s, inputs);
};

describe('deflect rules', () => {
  it('serves after a pause, at a random angle drawn from the state', () => {
    const a = createState(1);
    const b = createState(2);
    run(a, 60);
    run(b, 60);
    expect(a.ball.vx).toBeLessThan(0); // the first serve goes to player 0
    expect([a.ball.vy, a.rng]).not.toEqual([b.ball.vy, b.rng]);
  });

  it('moves paddles within the field', () => {
    const s = createState(1);
    run(s, 200, [UP, DOWN]);
    expect(s.paddles[0]).toBe(PADDLE_H >> 1);
    expect(s.paddles[1]).toBe(FIELD_H - (PADDLE_H >> 1));
  });

  it('a paddle returns the ball faster, angled by where it hit', () => {
    const s = createState(1);
    run(s, 60);
    s.ball = { x: PADDLE_X + fx(8), y: s.paddles[0] + fx(10), vx: fx(-3), vy: 0 };
    run(s, 3);
    expect(s.ball.vx).toBeGreaterThan(fx(3));
    expect(s.ball.vy).toBeGreaterThan(0);
  });

  it('bounces off the top and bottom', () => {
    const s = createState(1);
    run(s, 60);
    s.ball = { x: FIELD_W >> 1, y: fx(4), vx: fx(1), vy: fx(-3) };
    run(s, 2);
    expect(s.ball.vy).toBe(fx(3));
  });

  it('scores, serves toward the one who conceded, and freezes at the winning point', () => {
    const s = createState(1);
    run(s, 60);
    s.paddles[0] = fx(10); // out of the way
    s.ball = { x: fx(2), y: FIELD_H - fx(20), vx: fx(-4), vy: 0 };
    run(s, 1);
    expect(s.score).toEqual([0, 1]);
    expect(s.toward).toBe(0);
    s.score[1] = POINTS_TO_WIN - 1;
    s.serve = 0;
    s.ball = { x: fx(2), y: FIELD_H - fx(20), vx: fx(-4), vy: 0 };
    run(s, 1);
    expect(s.winner).toBe(1);
    const frozen = hashState({ ...s, frame: 0 });
    run(s, 50, [UP, UP]);
    expect(hashState({ ...s, frame: 0 })).toBe(frozen);
  });
});

describe('deflect determinism', () => {
  it('survives forced rollbacks', () => {
    const result = runSyncTest(
      deflect,
      createState(9),
      (f) => {
        // Inputs depend only on the frame number (the sync test replays them).
        const wobble = ((f >> 4) % 5) - 2;
        return [wobble > 0 ? UP : wobble < 0 ? DOWN : 0, (f >> 6) % 2 ? UP : DOWN];
      },
      2000,
      8,
    );
    expect(result.ok).toBe(true);
  });

  it('a scripted match reaches a winner and ends in the golden state', () => {
    const s = runScenarioState(SCENARIO_FRAMES);
    expect(s.winner).toBeGreaterThanOrEqual(0);
    expect(hashState(s) >>> 0).toBe(SCENARIO_GOLDEN_HASH);
    expect(scenarioInputs(s)).toHaveLength(2);
  });
});
