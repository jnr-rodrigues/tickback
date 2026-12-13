import type { Look } from '@tickback/content';
import { fxToFloat } from '@tickback/sim';
import { Container, Graphics } from 'pixi.js';
import { abilityKinds } from '../game/abilities.js';
import type { ArenaConfig } from '../game/config.js';
import type { ArenaState } from '../game/rules.js';
import { deriveEvents, type FxEvent, type Seen, snapshot } from './events.js';
import { density } from './quality.js';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  color: number;
  /** Flashes are drawn as a filled disc that shrinks; sparks as short streaks. */
  flash?: boolean;
}

interface Mote {
  x: number;
  y: number;
  speed: number;
  len: number;
  phase: number;
}

const SHIELD = abilityKinds.find('shield') ? abilityKinds.indexOf('shield') : -1;
const MAX_PARTICLES = 600;
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const hex = (color: string | undefined, fallback: number) =>
  color ? Number.parseInt(color.slice(1), 16) : fallback;

/**
 * Particles and weather for one view. Driven only by what the screen shows;
 * randomness here is cosmetic (Math.random is fine: nothing here is simulated).
 */
export class Effects {
  /** Under the players: muzzle flashes, sparks. */
  readonly under = new Graphics();
  /** Over everything in the arena: weather. */
  readonly over = new Container();
  readonly #weather = new Graphics();
  readonly #config: ArenaConfig;
  readonly #looks: ReadonlyMap<string, Look>;
  readonly #color: (player: number, players: number) => number;
  #players = 2;
  readonly #w: number;
  readonly #h: number;
  #parts: Particle[] = [];
  #motes: Mote[] = [];
  #seen: Seen | null = null;
  #last = 0;

  constructor(
    config: ArenaConfig,
    looks: ReadonlyMap<string, Look>,
    color: (player: number, players: number) => number,
  ) {
    this.#config = config;
    this.#looks = looks;
    this.#color = color;
    this.#w = fxToFloat(config.width);
    this.#h = fxToFloat(config.height);
    // Weather stays inside the arena.
    const mask = new Graphics().rect(0, 0, this.#w, this.#h).fill(0xffffff);
    this.over.addChild(mask, this.#weather);
    this.#weather.mask = mask;
  }

  /** Call once per drawn frame with the state on screen (or null when nothing is). */
  update(state: Readonly<ArenaState> | null, now = performance.now()): void {
    const dt = this.#last ? Math.min(3, (now - this.#last) / (1000 / 60)) : 1;
    this.#last = now;
    const amount = density();

    if (state) {
      const seen = snapshot(state, SHIELD);
      this.#players = seen.players.length;
      if (amount > 0) for (const e of deriveEvents(this.#seen, seen)) this.#spawn(e, amount);
      this.#seen = seen;
    }
    this.#stepParticles(dt, amount);
    this.#drawWeather(dt, amount);
  }

  #spawn(e: FxEvent, amount: number): void {
    const x = fxToFloat(e.x);
    const y = fxToFloat(e.y);
    const color = this.#color(e.player, this.#players);
    const count = (n: number) => Math.max(1, Math.round(n * amount));
    if (e.type === 'shot') {
      const weapon = this.#config.weapons[e.weapon];
      const look = weapon ? this.#looks.get(weapon.id) : undefined;
      const flash = hex(look?.muzzleFlash.color, 0xffd166);
      const size = look?.muzzleFlash.size ?? 9;
      const a = (e.aim / 65536) * Math.PI * 2;
      const reach = fxToFloat(this.#config.playerRadius) + 12;
      const mx = x + Math.cos(a) * reach;
      const my = y + Math.sin(a) * reach;
      this.#add({ x: mx, y: my, vx: 0, vy: 0, life: 4, max: 4, size, color: flash, flash: true });
      for (let i = 0; i < count(5); i++) {
        const t = a + rand(-0.5, 0.5);
        const v = rand(2, 5);
        this.#add({
          x: mx,
          y: my,
          vx: Math.cos(t) * v,
          vy: Math.sin(t) * v,
          life: 8,
          max: 8,
          size: 1.5,
          color: flash,
        });
      }
    } else if (e.type === 'hit' || e.type === 'block' || e.type === 'down') {
      const n = e.type === 'down' ? 28 : e.type === 'hit' ? 8 + Math.min(10, e.damage / 5) : 10;
      const tint = e.type === 'block' ? 0x9ad8ff : color;
      const life = e.type === 'down' ? 40 : 18;
      for (let i = 0; i < count(n); i++) {
        const t = rand(0, Math.PI * 2);
        const v = e.type === 'down' ? rand(1, 4.5) : rand(1.5, 4);
        const c = i % 3 === 0 ? 0xffffff : tint;
        this.#add({
          x,
          y,
          vx: Math.cos(t) * v,
          vy: Math.sin(t) * v,
          life,
          max: life,
          size: rand(1.2, 2.6),
          color: c,
        });
      }
    }
  }

  #add(p: Particle): void {
    if (this.#parts.length < MAX_PARTICLES) this.#parts.push(p);
  }

  #stepParticles(dt: number, amount: number): void {
    const g = this.under.clear();
    if (amount === 0) {
      this.#parts = [];
      return;
    }
    const alive: Particle[] = [];
    for (const p of this.#parts) {
      p.life -= dt;
      if (p.life <= 0) continue;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.9 ** dt;
      p.vy *= 0.9 ** dt;
      const k = p.life / p.max;
      if (p.flash) {
        g.circle(p.x, p.y, p.size * (0.5 + k * 0.5)).fill({ color: p.color, alpha: 0.85 * k });
      } else {
        g.moveTo(p.x, p.y)
          .lineTo(p.x - p.vx * 1.5, p.y - p.vy * 1.5)
          .stroke({ width: p.size, color: p.color, alpha: k });
      }
      alive.push(p);
    }
    this.#parts = alive;
  }

  #drawWeather(dt: number, amount: number): void {
    const g = this.#weather.clear();
    const kind = this.#config.weather;
    const target = kind === 'rain' ? 220 : kind === 'sandstorm' ? 260 : 0;
    const n = Math.round(target * amount);
    while (this.#motes.length < n) this.#motes.push(this.#mote(kind, true));
    if (this.#motes.length > n) this.#motes.length = n;
    if (n === 0) return;

    const [w, h] = [this.#w, this.#h];
    if (kind === 'rain') {
      g.rect(0, 0, w, h).fill({ color: 0x0b1a26, alpha: 0.14 * amount });
      for (const m of this.#motes) {
        m.y += m.speed * dt;
        m.x -= m.speed * 0.22 * dt;
        if (m.y > h || m.x < 0) Object.assign(m, this.#mote(kind, false));
        g.moveTo(m.x, m.y).lineTo(m.x + m.len * 0.22, m.y - m.len);
      }
      g.stroke({ width: 1.1, color: 0xa8d8f0, alpha: 0.35 });
    } else if (kind === 'sandstorm') {
      g.rect(0, 0, w, h).fill({ color: 0xc8a165, alpha: 0.1 * amount });
      for (const m of this.#motes) {
        m.x += m.speed * dt;
        m.phase += 0.05 * dt;
        m.y += Math.sin(m.phase) * 0.6 * dt;
        if (m.x > w) Object.assign(m, this.#mote(kind, false));
        g.moveTo(m.x, m.y).lineTo(m.x - m.len, m.y - Math.sin(m.phase) * 1.5);
      }
      g.stroke({ width: 1.3, color: 0xe9cf9c, alpha: 0.32 });
    }
  }

  /** A new raindrop / grain; `anywhere` scatters it over the map instead of entering at the edge. */
  #mote(kind: string | undefined, anywhere: boolean): Mote {
    const [w, h] = [this.#w, this.#h];
    if (kind === 'rain') {
      return {
        x: rand(0, w * 1.25),
        y: anywhere ? rand(0, h) : rand(-40, 0),
        speed: rand(9, 14),
        len: rand(8, 16),
        phase: 0,
      };
    }
    return {
      x: anywhere ? rand(0, w) : rand(-30, 0),
      y: rand(0, h),
      speed: rand(4, 9),
      len: rand(4, 12),
      phase: rand(0, 6.28),
    };
  }
}
