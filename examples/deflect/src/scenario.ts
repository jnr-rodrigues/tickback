import { botInput } from './bot.js';
import { createState, type DeflectState, step } from './game.js';

/** Scripted inputs: both bots track the ball, with a wobble so points are scored. */
export function scenarioInputs(s: Readonly<DeflectState>): number[] {
  const wobble = ((s.frame >> 5) % 7) * 6 - 18;
  return [botInput(s, 0, wobble), botInput(s, 1, -wobble)];
}

/** Plays the scripted match and returns the final state. */
export function runScenarioState(frames: number, seed = 0x5eed): DeflectState {
  const s = createState(seed);
  for (let f = 0; f < frames; f++) step(s, scenarioInputs(s));
  return s;
}
