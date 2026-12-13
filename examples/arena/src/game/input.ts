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

/** Bits 6..9: requested weapon slot + 1 (0 = keep the current weapon). */
const WEAPON_SHIFT = 6;
/** Bits 10..11: ability buttons (Q, E). */
const ABILITY_SHIFT = 10;
export const ABILITY_BUTTONS = 2;
/** Bits 12..15: chosen character + 1 (0 = no choice). Only read while a player may pick. */
const CHARACTER_SHIFT = 12;

export interface InputFrame {
  up?: boolean;
  down?: boolean;
  left?: boolean;
  right?: boolean;
  fire?: boolean;
  reload?: boolean;
  /** Binary angle, 0..65535. */
  aim: Angle;
  /** Switch to this weapon slot (0-based, up to 14). */
  weapon?: number;
  /** Ability buttons held, by ability index (Q = 0, E = 1). */
  abilities?: readonly boolean[];
  /** Character the player wants (0-based, up to 14). */
  character?: number;
}

export function encodeInput(i: InputFrame): number {
  let bits = 0;
  if (i.up) bits |= BUTTON.up;
  if (i.down) bits |= BUTTON.down;
  if (i.left) bits |= BUTTON.left;
  if (i.right) bits |= BUTTON.right;
  if (i.fire) bits |= BUTTON.fire;
  if (i.reload) bits |= BUTTON.reload;
  if (i.weapon !== undefined && i.weapon >= 0 && i.weapon < 15)
    bits |= (i.weapon + 1) << WEAPON_SHIFT;
  i.abilities?.forEach((held, k) => {
    if (held && k < ABILITY_BUTTONS) bits |= 1 << (ABILITY_SHIFT + k);
  });
  if (i.character !== undefined && i.character >= 0 && i.character < 15)
    bits |= (i.character + 1) << CHARACTER_SHIFT;
  return (bits | ((i.aim & 0xffff) << 16)) >>> 0;
}

export const aimOf = (bits: number): Angle => bits >>> 16;

/** Requested weapon slot, or -1 for none. */
export const weaponOf = (bits: number): number => ((bits >>> WEAPON_SHIFT) & 0xf) - 1;
/** Ability buttons as a bitmask (bit k = ability k held). */
export const abilitiesOf = (bits: number): number =>
  (bits >>> ABILITY_SHIFT) & ((1 << ABILITY_BUTTONS) - 1);
/** Requested character, or -1 for none. */
export const characterOf = (bits: number): number => ((bits >>> CHARACTER_SHIFT) & 0xf) - 1;
export const pressed = (bits: number, button: number): boolean => (bits & button) !== 0;

/** Converts a float angle in radians (e.g. from mouse position) to a binary angle. */
export const radiansToAngle = (rad: number): Angle =>
  Math.round((rad / (2 * Math.PI)) * 65536) & 0xffff;
