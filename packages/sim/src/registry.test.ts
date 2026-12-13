import { describe, expect, it } from 'vitest';
import { pointInAabb } from './collision.js';
import { type Fixed, FX_ONE, fx, fxFromFloat, fxMul } from './fixed.js';
import { type RngHolder, rngSpread } from './random.js';
import { Pipeline, Registry } from './registry.js';
import { defineComponent, World } from './world.js';

describe('Registry', () => {
  it('indexes definitions by registration order', () => {
    const r = new Registry<{ id: string; power: number }>('weapon');
    expect(r.register({ id: 'a', power: 1 })).toBe(0);
    expect(r.register({ id: 'b', power: 2 })).toBe(1);
    expect(r.indexOf('b')).toBe(1);
    expect(r.at(0).power).toBe(1);
    expect(r.find('zz')).toBeUndefined();
    expect(r.size).toBe(2);
    expect(r.all().map((x) => x.id)).toEqual(['a', 'b']);
    expect(() => r.register({ id: 'a', power: 3 })).toThrow();
    expect(() => r.indexOf('zz')).toThrow();
    expect(() => r.at(5)).toThrow(RangeError);
    r.freeze();
    expect(r.frozen).toBe(true);
    expect(() => r.register({ id: 'c', power: 1 })).toThrow();
  });

  it('fingerprints depend on kind, ids and order', () => {
    const make = (kind: string, ids: string[]) => {
      const r = new Registry<{ id: string }>(kind);
      for (const id of ids) r.register({ id });
      return r.fingerprint();
    };
    expect(make('w', ['a', 'b'])).toBe(make('w', ['a', 'b']));
    expect(make('w', ['a', 'b'])).not.toBe(make('w', ['b', 'a']));
    expect(make('w', ['a'])).not.toBe(make('t', ['a']));
  });
});

describe('Pipeline', () => {
  it('runs systems in order and lets games insert around existing ones', () => {
    const log: string[] = [];
    const p = new Pipeline<string[]>()
      .add('move', (s) => s.push('move'))
      .add('damage', (s) => s.push('damage'))
      .before('damage', 'shield', (s) => s.push('shield'))
      .after('move', 'terrain', (s) => s.push('terrain'));
    p.run(log, []);
    expect(log).toEqual(['move', 'terrain', 'shield', 'damage']);
    expect(p.names).toEqual(log);
    expect(() => p.add('move', () => {})).toThrow();
    expect(() => p.before('nope', 'x', () => {})).toThrow();
  });
});

/**
 * Acceptance test for #18: a game defines its own weapon and terrain
 * behavior on top of the core, without the core knowing about either.
 */
describe('a game built on the extension points', () => {
  const Body = defineComponent('body', ['x', 'y', 'weapon', 'cooldown']);
  const Shot = defineComponent('shot', ['x', 'y', 'vx']);

  interface WeaponDef {
    id: string;
    cooldown: number;
    fire(world: World, x: Fixed, y: Fixed, rng: RngHolder): void;
  }
  interface TerrainDef {
    id: string;
    area: { x: Fixed; y: Fixed; w: Fixed; h: Fixed };
    speed: Fixed;
  }

  const weapons = new Registry<WeaponDef>('weapon');
  weapons.register({
    id: 'scatter',
    cooldown: 5,
    fire(world, x, y, rng) {
      for (let i = 0; i < 3; i++) {
        const shot = world.create();
        world.add(shot, Shot, { x, y: y + rngSpread(rng, 2) * FX_ONE, vx: fx(10) });
      }
    },
  });
  const terrain = new Registry<TerrainDef>('terrain');
  terrain.register({
    id: 'mud',
    area: { x: fx(50), y: fx(-50), w: fx(100), h: fx(100) },
    speed: fxFromFloat(0.5),
  });
  weapons.freeze();
  terrain.freeze();

  const pipeline = new Pipeline<World>()
    .add('move', (w, inputs) => {
      for (const e of w.query(Body)) {
        const x = w.get(e, Body, 'x');
        const y = w.get(e, Body, 'y');
        let speed = fx(2);
        for (const t of terrain.all()) if (pointInAabb(x, y, t.area)) speed = fxMul(speed, t.speed);
        w.set(e, Body, 'x', x + (inputs[0] ?? 0) * speed);
      }
    })
    .add('fire', (w) => {
      for (const e of w.query(Body)) {
        const weapon = weapons.at(w.get(e, Body, 'weapon'));
        if (w.get(e, Body, 'cooldown') > 0) {
          w.set(e, Body, 'cooldown', w.get(e, Body, 'cooldown') - 1);
          continue;
        }
        weapon.fire(w, w.get(e, Body, 'x'), w.get(e, Body, 'y'), w);
        w.set(e, Body, 'cooldown', weapon.cooldown);
      }
    })
    .add('shots', (w) => {
      for (const s of w.query(Shot)) {
        w.set(s, Shot, 'x', w.get(s, Shot, 'x') + w.get(s, Shot, 'vx'));
        if (w.get(s, Shot, 'x') > fx(300)) w.destroy(s);
      }
      w.frame++;
    });

  const start = () => {
    const w = new World({ capacity: 128, components: [Body, Shot], seed: 77 });
    const hero = w.create();
    w.add(hero, Body, { weapon: weapons.indexOf('scatter') });
    return { w, hero };
  };

  it('uses the registered weapon and terrain', () => {
    const { w, hero } = start();
    pipeline.run(w, [1]);
    expect(w.get(hero, Body, 'x')).toBe(fx(2)); // normal ground
    expect(w.query(Shot)).toHaveLength(3); // scatter fires 3
    for (let i = 0; i < 24; i++) pipeline.run(w, [1]); // walks into the mud
    const before = w.get(hero, Body, 'x');
    pipeline.run(w, [1]);
    expect(w.get(hero, Body, 'x') - before).toBe(fx(1)); // mud halves speed
  });

  it('is deterministic and rollback-safe', () => {
    const play = (frames: number) => {
      const { w } = start();
      for (let f = 0; f < frames; f++) pipeline.run(w, [f % 3]);
      return w;
    };
    expect(play(300).hash()).toBe(play(300).hash());
    const w = play(100);
    const snap = w.clone();
    for (let f = 0; f < 20; f++) pipeline.run(w, [1]);
    const ahead = w.hash();
    w.copyFrom(snap);
    for (let f = 0; f < 20; f++) pipeline.run(w, [1]);
    expect(w.hash()).toBe(ahead);
  });
});
