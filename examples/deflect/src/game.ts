import type { RollbackGame } from '@tickback/netcode';
import {
  type Fixed,
  fnv1aWords,
  fx,
  fxClamp,
  fxDiv,
  fxFromFloat,
  fxMul,
  type RngHolder,
  rngInt,
} from '@tickback/sim';

/**
 * Deflect: two paddles, one ball, first to five. Every number here is an
 * integer or a Fixed (Q16.16): the state hashes the same on every machine.
 */
export const FIELD_W = fx(320);
export const FIELD_H = fx(180);
export const PADDLE_H = fx(36);
export const PADDLE_W = fx(4);
/** Distance from each side to the paddle's center. */
export const PADDLE_X = fx(14);
export const BALL_R = fx(3);
export const POINTS_TO_WIN = 5;

const PADDLE_SPEED = fx(4);
const SERVE_SPEED = fx(3);
const MAX_SPEED = fx(8);
/** Each return is 6% faster. */
const SPEEDUP = fxFromFloat(1.06);
/** Steepest vertical speed when the ball hits a paddle's tip. */
const MAX_VY = fx(4);
const SERVE_DELAY = 60;

export const UP = 1;
export const DOWN = 2;

export interface DeflectState extends RngHolder {
  frame: number;
  rng: number;
  /** Paddle centers, player 0 on the left. */
  paddles: [Fixed, Fixed];
  ball: { x: Fixed; y: Fixed; vx: Fixed; vy: Fixed };
  score: [number, number];
  /** Frames until the next serve (0 while the ball is in play). */
  serve: number;
  /** Who the next serve goes toward. */
  toward: number;
  /** Winning player, or -1. The game freezes once set. */
  winner: number;
}

export function createState(seed: number): DeflectState {
  return {
    frame: 0,
    rng: seed | 0,
    paddles: [FIELD_H >> 1, FIELD_H >> 1],
    ball: { x: FIELD_W >> 1, y: FIELD_H >> 1, vx: 0, vy: 0 },
    score: [0, 0],
    serve: SERVE_DELAY,
    toward: 0,
    winner: -1,
  };
}

const half = (v: Fixed) => v >> 1;

export function step(s: DeflectState, inputs: readonly number[]): void {
  s.frame++;
  if (s.winner >= 0) return;

  // Paddles.
  for (let p = 0; p < 2; p++) {
    const bits = inputs[p] ?? 0;
    const dir = (bits & DOWN ? 1 : 0) - (bits & UP ? 1 : 0);
    s.paddles[p] = fxClamp(
      ((s.paddles[p] as Fixed) + dir * PADDLE_SPEED) | 0,
      half(PADDLE_H),
      FIELD_H - half(PADDLE_H),
    );
  }

  const b = s.ball;
  if (s.serve > 0) {
    s.serve--;
    if (s.serve === 0) {
      // A random angle from the RNG kept in the state: every peer draws the same one.
      const steep = rngInt(s, 2 * 64 + 1) - 64;
      b.vx = s.toward === 0 ? -SERVE_SPEED : SERVE_SPEED;
      b.vy = fxMul(fxDiv(fx(steep), fx(64)), fx(2));
    }
    return;
  }

  b.x = (b.x + b.vx) | 0;
  b.y = (b.y + b.vy) | 0;

  // Top and bottom walls.
  if (b.y < BALL_R) {
    b.y = (2 * BALL_R - b.y) | 0;
    b.vy = -b.vy;
  } else if (b.y > FIELD_H - BALL_R) {
    b.y = (2 * (FIELD_H - BALL_R) - b.y) | 0;
    b.vy = -b.vy;
  }

  // Paddles: the ball bounces off the front face; where it hits sets the angle.
  for (let p = 0; p < 2; p++) {
    const movingToward = p === 0 ? b.vx < 0 : b.vx > 0;
    if (!movingToward) continue;
    const front = p === 0 ? PADDLE_X + half(PADDLE_W) : FIELD_W - PADDLE_X - half(PADDLE_W);
    const edge = p === 0 ? b.x - BALL_R : b.x + BALL_R;
    const crossed =
      p === 0 ? edge <= front && edge - b.vx > front : edge >= front && edge - b.vx < front;
    const offset = b.y - (s.paddles[p] as Fixed);
    if (!crossed || Math.abs(offset) > half(PADDLE_H) + BALL_R) continue;
    b.x = p === 0 ? front + BALL_R : front - BALL_R;
    const speed = Math.min(MAX_SPEED, fxMul(Math.abs(b.vx), SPEEDUP));
    b.vx = p === 0 ? speed : -speed;
    b.vy = fxMul(fxDiv(fxClamp(offset, -half(PADDLE_H), half(PADDLE_H)), half(PADDLE_H)), MAX_VY);
  }

  // A point.
  if (b.x < 0 || b.x > FIELD_W) {
    const scorer = b.x < 0 ? 1 : 0;
    s.score[scorer]++;
    if (s.score[scorer] >= POINTS_TO_WIN) s.winner = scorer;
    s.toward = 1 - scorer; // serve to the player who conceded
    s.serve = SERVE_DELAY;
    b.x = half(FIELD_W);
    b.y = half(FIELD_H);
    b.vx = 0;
    b.vy = 0;
  }
}

export function cloneState(s: DeflectState): DeflectState {
  return { ...s, paddles: [...s.paddles], ball: { ...s.ball }, score: [...s.score] };
}

export function hashState(s: DeflectState): number {
  const { ball: b } = s;
  return fnv1aWords(
    Int32Array.from([
      s.frame,
      s.rng,
      ...s.paddles,
      b.x,
      b.y,
      b.vx,
      b.vy,
      ...s.score,
      s.serve,
      s.toward,
      s.winner,
    ]),
  );
}

/** Deflect as a rollback game, for two players. */
export const deflect: RollbackGame<DeflectState> = {
  players: 2,
  step,
  clone: cloneState,
  hash: hashState,
};
