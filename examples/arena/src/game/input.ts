import type { Angle } from '@tickback/sim';

/**
 * One frame of input packed into a uint32: six button bits and a 16-bit aim
 * angle in the upper half. Aim is quantized on the client, so the simulation
 * only ever sees integers.
 */
export const BUTTON = {
  up: 1 << 0,
  down: 1 << 1,
  left: 1 << 2,
  right: 1 << 3,
  fire: 1 << 4,
  reload: 1 << 5,
} as const;

export interface InputFrame {
  up?: boolean;
  down?: boolean;
  left?: boolean;
  right?: boolean;
  fire?: boolean;
  reload?: boolean;
  /** Binary angle, 0..65535. */
  aim: Angle;
}

export function encodeInput(i: InputFrame): number {
  let bits = 0;
  if (i.up) bits |= BUTTON.up;
  if (i.down) bits |= BUTTON.down;
  if (i.left) bits |= BUTTON.left;
  if (i.right) bits |= BUTTON.right;
  if (i.fire) bits |= BUTTON.fire;
  if (i.reload) bits |= BUTTON.reload;
  return (bits | ((i.aim & 0xffff) << 16)) >>> 0;
}

export const aimOf = (bits: number): Angle => bits >>> 16;
export const pressed = (bits: number, button: number): boolean => (bits & button) !== 0;

/** Converts a float angle in radians (e.g. from mouse position) to a binary angle. */
export const radiansToAngle = (rad: number): Angle =>
  Math.round((rad / (2 * Math.PI)) * 65536) & 0xffff;
