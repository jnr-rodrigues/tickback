/** How much eye candy to draw. Each player picks their own; the simulation never sees it. */
export type Quality = 'full' | 'low' | 'off';

const KEY = 'tickback.quality';
const VALID: readonly Quality[] = ['full', 'low', 'off'];

let current: Quality = read();

function read(): Quality {
  try {
    const saved = globalThis.localStorage?.getItem(KEY);
    return VALID.includes(saved as Quality) ? (saved as Quality) : 'full';
  } catch {
    return 'full';
  }
}

export const quality = (): Quality => current;

export function setQuality(q: Quality): void {
  if (!VALID.includes(q)) return;
  current = q;
  try {
    globalThis.localStorage?.setItem(KEY, q);
  } catch {
    // Private mode: keep it for this page only.
  }
}

/** Particle and weather counts scale with this. */
export const density = (): number => (current === 'full' ? 1 : current === 'low' ? 0.4 : 0);
