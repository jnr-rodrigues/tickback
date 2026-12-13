import { fxToFloat } from '@tickback/sim';
import { encodeInput, radiansToAngle } from '../game/input.js';
import type { ArenaState } from '../game/rules.js';

/** Keyboard and pointer state. Reading it produces input bits; the simulation never sees floats. */
const keys = new Set<string>();
let firing = false;
let pointer: { owner: object; x: number; y: number } | null = null;
let arrowsAim = radiansToAngle(Math.PI);
let character = 0;

/** The character the local player wants; sent with every input and applied by the rules when allowed. */
export function setCharacter(index: number): void {
  character = index;
}

const PREVENT = ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];

export function listenToInput(): void {
  addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    if (PREVENT.includes(e.code)) e.preventDefault();
    keys.add(e.code);
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('blur', () => {
    keys.clear();
    firing = false;
  });
  addEventListener('pointerup', () => {
    firing = false;
  });
}

/** Called by a view when the pointer moves or presses over its arena. */
export function setPointer(owner: object, x: number, y: number, pressed?: boolean): void {
  pointer = { owner, x, y };
  if (pressed) firing = true;
}

const SLOT_KEYS = [
  'Digit1',
  'Digit2',
  'Digit3',
  'Digit4',
  'Digit5',
  'Digit6',
  'Digit7',
  'Digit8',
  'Digit9',
];
const slotKey = (): number | undefined => {
  const i = SLOT_KEYS.findIndex((k) => keys.has(k));
  return i >= 0 ? i : undefined;
};

/** WASD + mouse aim + click/Space to fire + R to reload + 1–9 to switch weapon + Q/E abilities. */
export function wasdInput(state: Readonly<ArenaState>, me: number, view: object): number {
  const self = state.players[me];
  let aim = self?.aim ?? 0;
  if (pointer && pointer.owner === view && self) {
    aim = radiansToAngle(Math.atan2(pointer.y - fxToFloat(self.y), pointer.x - fxToFloat(self.x)));
  }
  return encodeInput({
    up: keys.has('KeyW'),
    down: keys.has('KeyS'),
    left: keys.has('KeyA'),
    right: keys.has('KeyD'),
    fire: firing || keys.has('Space'),
    reload: keys.has('KeyR'),
    aim,
    abilities: [keys.has('KeyQ'), keys.has('KeyE')],
    character,
    ...(slotKey() !== undefined ? { weapon: slotKey() as number } : {}),
  });
}

/** Second local player: arrows move and aim, Enter fires, right Shift reloads, . and / abilities. */
export function arrowsInput(pick: number): number {
  const up = keys.has('ArrowUp');
  const down = keys.has('ArrowDown');
  const left = keys.has('ArrowLeft');
  const right = keys.has('ArrowRight');
  const dx = (right ? 1 : 0) - (left ? 1 : 0);
  const dy = (down ? 1 : 0) - (up ? 1 : 0);
  if (dx || dy) arrowsAim = radiansToAngle(Math.atan2(dy, dx));
  return encodeInput({
    up,
    down,
    left,
    right,
    fire: keys.has('Enter'),
    reload: keys.has('ShiftRight'),
    aim: arrowsAim,
    abilities: [keys.has('Period'), keys.has('Slash')],
    character: pick,
  });
}
