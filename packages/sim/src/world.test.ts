import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { fnv1a, fnv1aWords } from './hash.js';
import { rngInt } from './random.js';
import { defineComponent, indexOf, World } from './world.js';

const Position = defineComponent('position', ['x', 'y']);
const Health = defineComponent('health', ['hp']);
const Tag = defineComponent('tag', []);

const makeWorld = (capacity = 64) =>
  new World({ capacity, components: [Position, Health, Tag], seed: 9 });

describe('World', () => {
  it('creates entities with components and reads them back', () => {
    const w = makeWorld();
    const e = w.create();
    w.add(e, Position, { x: 10, y: -5 });
    w.add(e, Health, { hp: 100 });
    expect(w.get(e, Position, 'x')).toBe(10);
    w.set(e, Health, 'hp', 75);
    expect(w.column(Health, 'hp')[indexOf(e)]).toBe(75);
    expect(w.has(e, Tag)).toBe(false);
    expect(w.count).toBe(1);
    expect(w.rng).toBe(9);
  });

  it('removes components and destroys entities, invalidating old handles', () => {
    const w = makeWorld();
    const a = w.create();
    w.add(a, Position, { x: 1, y: 1 });
    w.remove(a, Position);
    expect(w.has(a, Position)).toBe(false);
    w.add(a, Position);
    expect(w.get(a, Position, 'x')).toBe(0); // cleared on remove
    w.destroy(a);
    expect(w.isAlive(a)).toBe(false);
    const b = w.create(); // reuses the slot with a new generation
    expect(indexOf(b)).toBe(indexOf(a));
    expect(b).not.toBe(a);
    expect(w.isAlive(a)).toBe(false);
    expect(() => w.get(a, Position, 'x')).toThrow();
    expect(() => w.add(a, Position)).toThrow();
    w.destroy(a); // no-op
    expect(w.count).toBe(1);
  });

  it('queries in slot order', () => {
    const w = makeWorld();
    const [a, b, c] = [w.create(), w.create(), w.create()];
    w.add(a, Position);
    w.add(b, Health);
    w.add(c, Position);
    w.add(c, Health);
    expect(w.query(Position)).toEqual([a, c]);
    expect(w.query(Position, Health)).toEqual([c]);
    expect(w.query()).toEqual([a, b, c]);
  });

  it('iteration order depends only on the create/destroy history', () => {
    const op = fc.oneof(fc.constant('create' as const), fc.nat({ max: 40 }));
    fc.assert(
      fc.property(fc.array(op, { maxLength: 120 }), (ops) => {
        const run = () => {
          const w = makeWorld();
          for (const o of ops) {
            if (o === 'create') {
              if (w.count < w.capacity) w.add(w.create(), Tag);
            } else {
              const live = w.query();
              const victim = live[o % Math.max(live.length, 1)];
              if (victim !== undefined) w.destroy(victim);
            }
          }
          return { order: w.query(Tag), hash: w.hash() };
        };
        expect(run()).toEqual(run());
      }),
    );
  });

  it('snapshots and restores exactly, including the random sequence', () => {
    const w = makeWorld();
    const e = w.create();
    w.add(e, Position, { x: 3, y: 4 });
    const snapshot = w.clone();
    const bytes = w.serialize();
    const rolled = [rngInt(w, 1000), rngInt(w, 1000)];
    w.set(e, Position, 'x', 99);
    w.destroy(w.create());
    w.frame++;
    expect(w.hash()).not.toBe(snapshot.hash());

    w.copyFrom(snapshot);
    expect(w.hash()).toBe(snapshot.hash());
    expect([rngInt(w, 1000), rngInt(w, 1000)]).toEqual(rolled);

    const restored = makeWorld();
    restored.deserialize(bytes);
    expect(restored.hash()).toBe(snapshot.hash());
    expect(restored.serialize()).toEqual(bytes);
  });

  it('rejects mismatched layouts, sizes and bad options', () => {
    expect(() => makeWorld().copyFrom(new World({ capacity: 8, components: [] }))).toThrow();
    expect(() => makeWorld().deserialize(new Uint8Array(4))).toThrow();
    expect(() => new World({ capacity: 0, components: [] })).toThrow(RangeError);
    expect(() => new World({ capacity: 4, components: [Tag, Tag] })).toThrow();
    const many = Array.from({ length: 32 }, (_, i) => defineComponent(`c${i}`, []));
    expect(() => new World({ capacity: 4, components: many })).toThrow(RangeError);
    const w = new World({ capacity: 1, components: [Position] });
    w.create();
    expect(() => w.create()).toThrow(RangeError);
    expect(() => w.query(Health)).toThrow();
    const e = w.query()[0] as number;
    expect(() => w.get(e, Position, 'z' as 'x')).toThrow();
  });

  it('hashes words exactly like FNV-1a over little-endian bytes', () => {
    const words = new Int32Array([0, -1, 0x12345678, 42]);
    const bytes = new Uint8Array(16);
    const view = new DataView(bytes.buffer);
    words.forEach((w, i) => {
      view.setInt32(i * 4, w, true);
    });
    expect(fnv1aWords(words)).toBe(fnv1a(bytes));
  });
});
