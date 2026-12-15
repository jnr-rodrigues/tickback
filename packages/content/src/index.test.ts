import { describe, expect, it } from 'vitest';
import {
  checkContent,
  parseAbility,
  parseCharacter,
  parseLook,
  parseMap,
  parseWeapon,
  solidBoxes,
  validateContent,
} from './index.js';

const file = (path: string, data: unknown) => ({ path, data });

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

describe('checkContent', () => {
  const map = {
    id: 'yard',
    name: 'Yard',
    size: { w: 100, h: 100 },
    visual: { tileset: 'concrete' },
    spawns: [
      [10, 10],
      [90, 90],
    ],
    walls: [{ x: 40, y: 40, w: 20, h: 20 }],
    zones: [
      {
        kind: 'sand',
        effect: { speed: 0.5 },
        polygon: [
          [0, 0],
          [30, 0],
          [0, 30],
        ],
      },
    ],
  };

  it('accepts a consistent content set and fills weapon defaults', () => {
    expect(
      checkContent({
        maps: [file('maps/yard.json', map)],
        weapons: [file('w/sidearm-basic.json', weapon)],
      }),
    ).toEqual([]);
    expect(parseWeapon(weapon)).toMatchObject({
      pellets: 1,
      bulletSpeed: 9,
      rangeTicks: 80,
      equipTicks: 20,
    });
  });

  it('explains every broken rule with file, place and reason', () => {
    const broken = {
      ...map,
      spawns: [
        [10, 10],
        [50, 50],
        [120, 5],
      ],
      walls: [...map.walls, { x: 90, y: 0, w: 20, h: 10 }],
      zones: [
        {
          ...map.zones[0],
          polygon: [
            [0, 0],
            [130, 0],
            [0, 30],
          ],
        },
      ],
    };
    const issues = checkContent({
      maps: [file('maps/other-name.json', broken), file('maps/yard.json', map)],
      weapons: [file('w/bad.json', { ...weapon, id: 'bad', pellets: 0 })],
    });
    const text = issues.map((i) => `${i.path} ${i.at}: ${i.message}`);
    expect(text).toEqual(
      expect.arrayContaining([
        'maps/other-name.json id: must match the file name ("other-name")',
        'maps/other-name.json walls.1: wall (90, 0, 20×10) goes outside the 100×100 map',
        'maps/other-name.json spawns.1: (50, 50) is inside walls.0',
        'maps/other-name.json spawns.2: (120, 5) is outside the 100×100 map',
        'maps/other-name.json zones.0.polygon.1: (130, 0) is outside the 100×100 map',
        'maps/yard.json id: "yard" is already used by maps/other-name.json',
      ]),
    );
    expect(text.some((t) => t.startsWith('w/bad.json pellets:'))).toBe(true);
  });
});

describe('maps v2: areas, props and symmetry', () => {
  const base = {
    id: 'keep',
    name: 'Keep',
    size: { w: 200, h: 100 },
    visual: { tileset: 'stone' },
    spawns: [
      [20, 50],
      [180, 50],
    ],
    walls: [
      { x: 40, y: 10, w: 20, h: 20 },
      { x: 140, y: 70, w: 20, h: 20 },
    ],
    areas: [
      {
        id: 'site-a',
        kind: 'bomb-site',
        polygon: [
          [80, 10],
          [120, 10],
          [100, 40],
        ],
      },
    ],
    props: [
      { kind: 'barrel', x: 90, y: 45, w: 10, h: 10, solid: true },
      { kind: 'torch', x: 5, y: 5, w: 4, h: 4 },
    ],
  };

  it('keeps areas and props, with defaults, and lists solid boxes', () => {
    const map = parseMap(base);
    expect(map.areas[0]).toMatchObject({ id: 'site-a', kind: 'bomb-site' });
    expect(map.props[1]).toMatchObject({ kind: 'torch', rotation: 0, solid: false });
    expect(solidBoxes(map)).toEqual([...base.walls, { x: 90, y: 45, w: 10, h: 10 }]);
    expect(parseMap({ ...base, areas: undefined, props: undefined })).toMatchObject({
      areas: [],
      props: [],
    });
  });

  it('refuses huge maps', () => {
    expect(validateContent('maps', { ...base, size: { w: 9000, h: 100 } }).ok).toBe(false);
    expect(validateContent('maps', { ...base, size: { w: 8000, h: 8000 } }).ok).toBe(true);
  });

  it('checks areas, props and spawns against them', () => {
    const broken = {
      ...base,
      spawns: [
        [20, 50],
        [95, 50],
      ],
      areas: [
        ...base.areas,
        {
          id: 'site-a',
          kind: 'bomb-site',
          polygon: [
            [0, 0],
            [10, 0],
            [210, 5],
          ],
        },
      ],
      props: [...base.props, { kind: 'crate', x: 195, y: 0, w: 10, h: 10 }],
    };
    const text = checkContent({ maps: [file('maps/keep.json', broken)] }).map(
      (i) => `${i.at}: ${i.message}`,
    );
    expect(text).toEqual(
      expect.arrayContaining([
        'areas.1.id: "site-a" is already used by areas.0',
        'areas.1.polygon.2: (210, 5) is outside the 200×100 map',
        'props.2: prop (195, 0, 10×10) goes outside the 200×100 map',
        'spawns.1: (95, 50) is inside props.0',
      ]),
    );
  });

  it('checks point symmetry when the map asks for it', () => {
    const fair = {
      ...base,
      props: [{ kind: 'barrel', x: 95, y: 45, w: 10, h: 10, solid: true }],
      symmetry: 'point',
    };
    expect(checkContent({ maps: [file('maps/keep.json', fair)] })).toEqual([]);
    const lopsided = { ...fair, walls: [base.walls[0]] };
    const text = checkContent({ maps: [file('maps/keep.json', lopsided)] }).map((i) => i.message);
    expect(text).toEqual([expect.stringContaining('has no twin')]);
  });
});

describe('characters, abilities and looks', () => {
  const dash = {
    id: 'quick-step',
    name: 'Quick step',
    kind: 'dash',
    cooldownTicks: 240,
    durationTicks: 8,
    speed: 9,
  };
  const hero = { id: 'kestrel', name: 'Kestrel', abilities: ['quick-step'] };
  const look = {
    id: 'sidearm-basic-default',
    weapon: 'sidearm-basic',
    tracer: { color: '#ffd166' },
  };
  const files = (extra: Record<string, unknown> = {}) => ({
    abilities: [{ path: 'a/quick-step.json', data: dash }],
    characters: [{ path: 'c/kestrel.json', data: { ...hero, ...extra } }],
    weapons: [{ path: 'w/sidearm-basic.json', data: weapon }],
    looks: [{ path: 'l/sidearm-basic-default.json', data: look }],
  });

  it('accepts a consistent set and fills defaults', () => {
    expect(checkContent(files())).toEqual([]);
    expect(parseCharacter(hero)).toMatchObject({ slot: 99, maxHp: 100, speed: 1, look: {} });
    expect(parseAbility(dash)).toMatchObject({ charges: 1 });
    expect(parseLook(look).muzzleFlash).toEqual({});
  });

  it('reports references to missing abilities and weapons', () => {
    const issues = checkContent({
      ...files({ abilities: ['quick-step', 'nope'] }),
      looks: [{ path: 'l/x.json', data: { ...look, id: 'x', weapon: 'ghost-gun' } }],
    });
    expect(issues).toEqual([
      { path: 'c/kestrel.json', at: 'abilities.1', message: 'unknown ability "nope"' },
      { path: 'l/x.json', at: 'weapon', message: 'unknown weapon "ghost-gun"' },
    ]);
  });

  it('weapon sprites: picture, size and anchors (skins)', () => {
    const sprite = {
      image: 'weapons/crossbow.png',
      length: 34,
      grip: [0.5, 0.8],
      muzzle: [0.5, 0.05],
    };
    expect(parseLook({ ...look, sprite }).sprite).toEqual({ ...sprite, hands: 'two' });
    expect(parseLook(look).sprite).toBeUndefined();
    for (const bad of [
      { ...sprite, image: '../secret.png' },
      { ...sprite, image: '/abs.png' },
      { ...sprite, image: 'x.gif' },
      { ...sprite, grip: [1.2, 0] },
      { ...sprite, length: 0 },
      { ...sprite, hands: 'three' },
    ]) {
      expect(validateContent('looks', { ...look, sprite: bad }).ok).toBe(false);
    }
  });

  it('validates colors and limits', () => {
    expect(validateContent('characters', { ...hero, look: { accent: 'red' } }).ok).toBe(false);
    expect(validateContent('characters', { ...hero, speed: 3 }).ok).toBe(false);
    expect(validateContent('abilities', { ...dash, charges: 9 }).ok).toBe(false);
  });
});
