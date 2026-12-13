import { describe, expect, it } from 'vitest';
import { parseMap, parseWeapon, validateContent } from './index.js';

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
      walls: [{ x: 160, y: 110, w: 88, h: 88 }],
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

describe('map walls', () => {
  it('rejects walls without a positive size', () => {
    const map = {
      id: 'tiny',
      name: 'Tiny',
      size: { w: 100, h: 100 },
      visual: { tileset: 'concrete' },
      spawns: [
        [10, 10],
        [90, 90],
      ],
      walls: [{ x: 1, y: 1, w: 0, h: 5 }],
    };
    const result = validateContent('maps', map);
    expect(result.ok).toBe(false);
  });
});

describe('parse helpers', () => {
  it('returns typed content with defaults', () => {
    expect(parseWeapon(weapon).magazine).toBe(12);
    const map = parseMap({
      id: 'empty',
      name: 'Empty',
      size: { w: 10, h: 10 },
      visual: { tileset: 'concrete' },
      spawns: [
        [1, 1],
        [9, 9],
      ],
    });
    expect(map.walls).toEqual([]);
    expect(map.zones).toEqual([]);
  });

  it('throws on invalid content', () => {
    expect(() => parseWeapon({ id: 'x' })).toThrow();
  });
});
