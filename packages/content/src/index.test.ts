import { describe, expect, it } from 'vitest';
import { validateContent } from './index.js';

const weapon = {
  id: 'sidearm-basic',
  name: 'Basic sidearm',
  damage: 20,
  fireIntervalTicks: 12,
  magazine: 12,
  reloadTicks: 90,
  spread: 2,
};

describe('validateContent', () => {
  it('accepts a valid weapon', () => {
    expect(validateContent('weapons', weapon)).toEqual({ ok: true });
  });

  it('reports every problem with its path', () => {
    const result = validateContent('weapons', { ...weapon, id: 'Bad Id', magazine: 0 });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues).toHaveLength(2);
      expect(result.issues.join('\n')).toMatch(/^id:/m);
      expect(result.issues.join('\n')).toMatch(/^magazine:/m);
    }
  });

  it('accepts a map with a slowing sand zone', () => {
    const map = {
      id: 'dunes',
      name: 'Dunes',
      size: { w: 400, h: 250 },
      visual: { tileset: 'desert', weather: 'sandstorm' },
      spawns: [
        [40, 200],
        [360, 50],
      ],
      zones: [
        {
          kind: 'sand',
          effect: { speed: 0.7 },
          polygon: [
            [120, 40],
            [220, 40],
            [220, 110],
          ],
        },
      ],
    };
    expect(validateContent('maps', map)).toEqual({ ok: true });
  });
});
