import { fx } from '@tickback/sim';
import { describe, expect, it } from 'vitest';
import { abilityKinds, inField } from './abilities.js';
import type { ArenaConfig } from './config.js';
import { trainingYard } from './content.js';
import { encodeInput } from './input.js';
import { type ArenaState, createArenaState, type PlayerState, stepArena } from './rules.js';

const cfg: ArenaConfig = trainingYard;
const KESTREL = cfg.characters.findIndex((c) => c.id === 'kestrel');
const ANVIL = cfg.characters.findIndex((c) => c.id === 'anvil');
const ability = (character: number, k: number) => cfg.characters[character]?.abilities[k];

/** Two players; `character` for player 1, the second character for player 2. */
function match(character: number): ArenaState {
  const s = createArenaState(cfg, 2);
  stepArena(cfg, s, [
    encodeInput({ aim: 0, character }),
    encodeInput({ aim: 0, character: ANVIL }),
  ]);
  return s;
}
const me = (s: ArenaState) => s.players[0] as PlayerState;
const press = (s: ArenaState, k: number, extra: Parameters<typeof encodeInput>[0] = { aim: 0 }) => {
  const abilities = [k === 0, k === 1];
  stepArena(cfg, s, [encodeInput({ ...extra, abilities }), 0]);
};
const idle = (s: ArenaState, n = 1) => {
  for (let i = 0; i < n; i++) stepArena(cfg, s, [encodeInput({ aim: 0 }), 0]);
};

describe('ability kinds', () => {
  it('are registered once and frozen', () => {
    expect(abilityKinds.all().map((k) => k.id)).toEqual(['dash', 'shield', 'smoke', 'slow-field']);
    expect(abilityKinds.frozen).toBe(true);
  });
});

describe('character pick', () => {
  it('applies during warm-up with the character stats', () => {
    const s = match(ANVIL);
    expect(me(s)).toMatchObject({ character: ANVIL, hp: cfg.characters[ANVIL]?.maxHp });
  });

  it('after warm-up only applies at the next respawn', () => {
    const s = match(KESTREL);
    idle(s, cfg.warmupTicks);
    stepArena(cfg, s, [encodeInput({ aim: 0, character: ANVIL }), 0]);
    expect(me(s).character).toBe(KESTREL);
    me(s).hp = 0;
    me(s).respawn = 2;
    stepArena(cfg, s, [encodeInput({ aim: 0, character: ANVIL }), 0]);
    expect(me(s).character).toBe(ANVIL);
    idle(s, 3);
    expect(me(s)).toMatchObject({ respawn: 0, character: ANVIL, hp: cfg.characters[ANVIL]?.maxHp });
  });
});

describe('abilities', () => {
  it('dash moves fast along the input, fires on press only and spends a charge', () => {
    const s = match(KESTREL);
    const dash = ability(KESTREL, 0);
    if (!dash) throw new Error('kestrel has no dash');
    const x0 = me(s).x;
    press(s, 0, { aim: 0, right: true });
    press(s, 0, { aim: 0, right: true }); // still held: no second dash
    expect(me(s).charges[0]).toBe(dash.charges - 1);
    idle(s, dash.durationTicks);
    expect(me(s).x - x0).toBeGreaterThan(dash.speed * (dash.durationTicks - 1));
    expect(me(s).statuses).toHaveLength(0);
  });

  it('charges come back one cooldown at a time', () => {
    const s = match(KESTREL);
    const dash = ability(KESTREL, 0);
    if (!dash) throw new Error('kestrel has no dash');
    for (let n = 0; n < dash.charges; n++) {
      press(s, 0);
      idle(s);
    }
    expect(me(s).charges[0]).toBe(0);
    press(s, 0); // nothing left
    expect(me(s).charges[0]).toBe(0);
    idle(s, dash.cooldownTicks);
    expect(me(s).charges[0]).toBe(1);
    idle(s, dash.cooldownTicks);
    expect(me(s).charges[0]).toBe(dash.charges);
    expect(me(s).recharge[0]).toBe(0);
  });

  it('shield absorbs damage up to its amount, then breaks', () => {
    const s = match(ANVIL);
    press(s, 0);
    const hp = me(s).hp;
    const hit = (damage: number) => {
      s.bullets.push({
        x: me(s).x - fx(40),
        y: me(s).y,
        vx: fx(30),
        vy: 0,
        owner: 1,
        ttl: 5,
        damage,
        weapon: 0,
      });
      idle(s);
    };
    hit(40);
    expect(me(s).hp).toBe(hp);
    hit(40); // 20 left in the shield
    expect(me(s).hp).toBe(hp - 20);
    expect(me(s).statuses).toHaveLength(0);
  });

  it('slow field slows the others, not its owner, and expires', () => {
    const s = match(ANVIL);
    // A tar pit from player 2 right under player 1; then the same pit as player 1's own.
    const pit = ability(ANVIL, 1);
    if (!pit) throw new Error('anvil has no slow field');
    s.fields.push({
      kind: pit.kind,
      owner: 1,
      x: me(s).x,
      y: me(s).y,
      radius: pit.radius,
      ttl: 50,
      factor: pit.speed,
    });
    const x0 = me(s).x;
    stepArena(cfg, s, [encodeInput({ aim: 0, right: true }), 0]);
    const slowed = me(s).x - x0;
    s.fields[0] = { ...(s.fields[0] as NonNullable<(typeof s.fields)[0]>), owner: 0 };
    const x1 = me(s).x;
    stepArena(cfg, s, [encodeInput({ aim: 0, right: true }), 0]);
    expect(slowed).toBeLessThan(me(s).x - x1);
    idle(s, 60);
    expect(s.fields).toHaveLength(0);
  });

  it('smoke lands along the aim, inside the map, with no effect on movement', () => {
    const s = match(KESTREL);
    const smoke = ability(KESTREL, 1);
    if (!smoke) throw new Error('kestrel has no smoke');
    press(s, 1, { aim: 0 });
    const f = s.fields[0];
    expect(f).toMatchObject({ owner: 0, radius: smoke.radius, factor: 1 << 16 });
    expect(f?.x).toBe(Math.min(cfg.width, me(s).x + smoke.amount));
    expect(inField(f as NonNullable<typeof f>, f?.x ?? 0, (f?.y ?? 0) + smoke.radius)).toBe(true);
    expect(inField(f as NonNullable<typeof f>, f?.x ?? 0, (f?.y ?? 0) + smoke.radius + 1)).toBe(
      false,
    );
  });
});
