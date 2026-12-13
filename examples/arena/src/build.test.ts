import { describe, expect, it } from 'vitest';
import { contentFingerprint, fingerprint } from './build.js';
import { abilities, characters, maps, weapons } from './game/content.js';

const content = { maps, weapons, abilities, characters };
const base = contentFingerprint(content, 1);

describe('content fingerprint', () => {
  it('is what the build exports, and depends on the rules hash', () => {
    expect(typeof fingerprint).toBe('number');
    expect(contentFingerprint(content, 2)).not.toBe(base);
  });

  it('ignores looks: map visuals and character accents', () => {
    const restyled = {
      ...content,
      maps: maps.map((m) => ({ ...m, visual: { ...m.visual, tileset: 'neon', weather: 'snow' } })),
      characters: characters.map((c) => ({ ...c, look: { accent: '#000000' } })),
    };
    expect(contentFingerprint(restyled, 1)).toBe(base);
  });

  it('changes with any gameplay value', () => {
    const [first, ...rest] = weapons;
    if (!first) throw new Error('no weapons');
    expect(
      contentFingerprint(
        { ...content, weapons: [{ ...first, damage: first.damage + 1 }, ...rest] },
        1,
      ),
    ).not.toBe(base);
    const [c, ...others] = characters;
    if (!c) throw new Error('no characters');
    expect(
      contentFingerprint({ ...content, characters: [{ ...c, maxHp: c.maxHp + 1 }, ...others] }, 1),
    ).not.toBe(base);
  });
});
