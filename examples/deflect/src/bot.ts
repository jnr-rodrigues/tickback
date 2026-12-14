import { fxToFloat } from '@tickback/sim';
import { type DeflectState, DOWN, UP } from './game.js';

/**
 * Follows the ball with a dead zone. Bots produce inputs like players do,
 * so floats are fine here: nothing in this file runs inside the simulation.
 */
export function botInput(s: Readonly<DeflectState>, me: number, sloppiness = 0): number {
  const target = fxToFloat(s.ball.y) + sloppiness;
  const paddle = fxToFloat(s.paddles[me] ?? 0);
  if (target < paddle - 4) return UP;
  if (target > paddle + 4) return DOWN;
  return 0;
}
