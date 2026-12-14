import { fxToFloat, pointInPolygon } from '@tickback/sim';
import { Container, Graphics, Text } from 'pixi.js';
import { Effects } from '../fx/effects.js';
import { abilityKinds } from '../game/abilities.js';
import type { ArenaConfig } from '../game/config.js';
import { looks } from '../game/content.js';
import { type ArenaState, teamOf, teamScore } from '../game/rules.js';
import { setPointer } from './input.js';

/** What a view needs to draw one frame, from a live peer or a replay. */
export interface ViewFrame {
  readonly state: Readonly<ArenaState>;
  /** Player whose HUD is shown. */
  readonly me: number;
  /** Overlay lines; shown when the debug overlay is on. */
  readonly debug: readonly string[];
  readonly desync: boolean;
  readonly depths: readonly number[];
  readonly ghost: { readonly x: number; readonly y: number; readonly ttl: number } | null;
}

export const HEADER = 34;
export const COLORS = [0x2fc9d6, 0xff5a4e];
/** Team colors; teammates get lighter and darker shades of their team's color. */
const TEAM_SHADES = [
  [0x2fc9d6, 0x8de6ee, 0x1b8f99],
  [0xff5a4e, 0xffa199, 0xc23a30],
];

/** Color of a player: their team's, shaded by their place in the team. */
export function colorOf(player: number, players: number): number {
  const team = teamOf(player, players);
  const member = team === 0 ? player : player - Math.ceil(players / 2);
  return TEAM_SHADES[team]?.[member % 3] ?? 0xffffff;
}

/** Map looks per tileset. Visual only: never part of the simulation or the fingerprint. */
interface Theme {
  floor: number;
  grid: number;
  gridAlpha: number;
  wall: number;
  wallTop: number;
  /** Extra decoration drawn on each wall (planks, cracks...). */
  wallDetail?: (g: Graphics, x: number, y: number, w: number, h: number) => void;
}

const THEMES: Record<string, Theme> = {
  concrete: { floor: 0x1c1a24, grid: 0xffffff, gridAlpha: 0.05, wall: 0x3b3446, wallTop: 0x4d4459 },
  desert: {
    floor: 0x2b2219,
    grid: 0xf3d9a8,
    gridAlpha: 0.035,
    wall: 0x7a5a3a,
    wallTop: 0x9c7650,
    wallDetail: (g, x, y, w, h) => {
      g.moveTo(x + w * 0.2, y + h * 0.35)
        .lineTo(x + w * 0.45, y + h * 0.5)
        .lineTo(x + w * 0.4, y + h * 0.8);
      g.stroke({ width: 1.5, color: 0x4f3a25, alpha: 0.7 });
    },
  },
  harbor: {
    floor: 0x1b2227,
    grid: 0xb8d4e3,
    gridAlpha: 0.04,
    wall: 0x5c4630,
    wallTop: 0x7a5d40,
    wallDetail: (g, x, y, w, h) => {
      for (let py = y + 10; py < y + h; py += 10) g.moveTo(x + 2, py).lineTo(x + w - 2, py);
      g.stroke({ width: 1, color: 0x3a2b1d, alpha: 0.8 });
    },
  },
};

/** Zone looks per kind; unknown kinds get a neutral hatch. */
const ZONES: Record<string, { fill: number; edge: number; speck: number }> = {
  sand: { fill: 0xc8a165, edge: 0xe2bf83, speck: 0xe9cf9c },
  water: { fill: 0x2b6f9e, edge: 0x6fb3d9, speck: 0xa8d8f0 },
};
const FONT = 'system-ui, sans-serif';

/** Draws one peer's view of the arena: world, HUD and the debug overlay. */
export class ArenaView {
  readonly root = new Container();
  readonly #title: Text;
  readonly #hud: Text;
  readonly #dynamic = new Graphics();
  readonly #debug: Text;
  readonly #spark = new Graphics();
  readonly #banner: Text;
  readonly config: ArenaConfig;
  readonly width: number;
  readonly height: number;
  readonly #radius: number;
  readonly #effects: Effects;
  /** Character and ability charges, top-left inside the arena. */
  readonly #kit: Text;

  constructor(title: string, color: number, config: ArenaConfig) {
    this.config = config;
    this.width = fxToFloat(config.width);
    this.height = fxToFloat(config.height);
    this.#radius = fxToFloat(config.playerRadius);
    const ARENA_W = this.width;
    const ARENA_H = this.height;
    this.#title = new Text({
      text: title,
      style: { fill: color, fontSize: 18, fontFamily: FONT, fontWeight: '600' },
    });
    this.#title.position.set(0, 4);
    this.#hud = new Text({ text: '', style: { fill: '#f1edf5', fontSize: 16, fontFamily: FONT } });
    this.#hud.anchor.set(1, 0);
    this.#hud.position.set(ARENA_W, 4);

    const world = new Container();
    world.position.set(0, HEADER);
    this.#debug = new Text({
      text: '',
      style: {
        fill: '#e8e3ee',
        fontSize: 13,
        fontFamily: 'ui-monospace, Menlo, monospace',
        lineHeight: 17,
      },
    });
    this.#debug.position.set(10, ARENA_H - 62);
    this.#kit = new Text({
      text: '',
      style: {
        fill: '#f1edf5',
        fontSize: 14,
        fontFamily: FONT,
        dropShadow: { alpha: 0.8, blur: 2, distance: 0 },
      },
    });
    this.#kit.position.set(10, 8);
    this.#spark.position.set(ARENA_W - 250, ARENA_H - 48);
    this.#banner = new Text({
      text: '',
      style: {
        fill: '#f1edf5',
        fontSize: 22,
        fontFamily: FONT,
        fontWeight: '600',
        align: 'center',
        wordWrap: true,
        wordWrapWidth: ARENA_W - 80,
      },
    });
    this.#banner.anchor.set(0.5);
    this.#banner.position.set(ARENA_W / 2, ARENA_H / 2);
    this.#effects = new Effects(config, looks, colorOf);
    world.addChild(
      drawFloor(config),
      this.#effects.under,
      this.#dynamic,
      this.#effects.over,
      this.#kit,
      this.#debug,
      this.#spark,
      this.#banner,
    );
    this.root.addChild(this.#title, this.#hud, world);

    world.eventMode = 'static';
    world.hitArea = {
      contains: (x: number, y: number) => x >= 0 && y >= 0 && x <= this.width && y <= this.height,
    };
    world.on('pointermove', (e) => {
      const p = world.toLocal(e.global);
      setPointer(this, p.x, p.y);
    });
    world.on('pointerdown', (e) => {
      const p = world.toLocal(e.global);
      setPointer(this, p.x, p.y, true);
    });
  }

  #kindId(kind: number): string {
    return abilityKinds.at(kind).id;
  }

  set title(text: string) {
    this.#title.text = text;
  }

  /** A message over the arena (waiting, disconnected...). Empty hides it. */
  set banner(text: string) {
    this.#banner.text = text;
  }

  draw(frame: ViewFrame | null, debug: boolean): void {
    const g = this.#dynamic.clear();
    this.#debug.visible = debug && frame !== null;
    this.#spark.visible = debug && frame !== null;
    this.#effects.update(frame?.state ?? null);
    if (!frame) {
      this.#hud.text = '';
      this.#kit.text = '';
      return;
    }
    const s = frame.state;
    const me = frame.me;
    const config = this.config;
    const R = this.#radius;

    // Slow fields under the players.
    for (const f of s.fields) {
      if (this.#kindId(f.kind) !== 'slow-field') continue;
      const fade = Math.min(1, f.ttl / 30);
      g.circle(fxToFloat(f.x), fxToFloat(f.y), fxToFloat(f.radius)).fill({
        color: 0x241a2e,
        alpha: 0.55 * fade,
      });
      g.circle(fxToFloat(f.x), fxToFloat(f.y), fxToFloat(f.radius)).stroke({
        width: 2,
        color: colorOf(f.owner, s.players.length),
        alpha: 0.6 * fade,
      });
    }

    for (const b of s.bullets) {
      const x = fxToFloat(b.x);
      const y = fxToFloat(b.y);
      const id = config.weapons[b.weapon]?.id;
      const tracer = (id ? looks.get(id)?.tracer : undefined) ?? {};
      const length = tracer.length ?? 1.6;
      const width = tracer.width ?? 3;
      const tail = { x: x - fxToFloat(b.vx) * length, y: y - fxToFloat(b.vy) * length };
      // Owner colour outside (who shot it matters), the weapon's look in the core.
      g.moveTo(tail.x, tail.y)
        .lineTo(x, y)
        .stroke({ width, color: colorOf(b.owner, s.players.length), alpha: 0.9 });
      if (tracer.color) {
        g.moveTo(tail.x, tail.y)
          .lineTo(x, y)
          .stroke({
            width: Math.max(1, width * 0.45),
            color: Number.parseInt(tracer.color.slice(1), 16),
          });
      }
    }
    s.players.forEach((p, i) => {
      if (p.respawn > 0) return;
      const x = fxToFloat(p.x);
      const y = fxToFloat(p.y);
      const a = (p.aim / 65536) * Math.PI * 2;
      const color = colorOf(i, s.players.length);
      g.moveTo(x, y)
        .lineTo(x + Math.cos(a) * (R + 10), y + Math.sin(a) * (R + 10))
        .stroke({ width: 5, color });
      g.circle(x, y, R).fill(color);
      if (i === me) g.circle(x, y, R + 4).stroke({ width: 2, color: 0xffffff, alpha: 0.5 });
      const maxHp = config.characters[p.character]?.maxHp ?? 100;
      g.rect(x - 16, y - R - 10, 32, 4).fill({ color: 0x000000, alpha: 0.5 });
      g.rect(x - 16, y - R - 10, (32 * Math.max(0, p.hp)) / maxHp, 4).fill(color);
      for (const st of p.statuses) {
        const kind = this.#kindId(st.kind);
        if (kind === 'shield') {
          g.circle(x, y, R + 7).stroke({
            width: 3,
            color: 0x9ad8ff,
            alpha: 0.5 + 0.4 * Math.min(1, st.a / 30),
          });
        } else if (kind === 'dash') {
          g.circle(x - fxToFloat(st.a) * 1.5, y - fxToFloat(st.b) * 1.5, R * 0.8).fill({
            color,
            alpha: 0.25,
          });
        }
      }
    });

    // Smoke goes over everything: what it hides is a rendering matter (see the README on P2P limits).
    for (const f of s.fields) {
      if (this.#kindId(f.kind) !== 'smoke') continue;
      const fade = Math.min(1, f.ttl / 45);
      const cx = fxToFloat(f.x);
      const cy = fxToFloat(f.y);
      const r = fxToFloat(f.radius);
      for (let k = 0; k < 7; k++) {
        const t = (k / 7) * Math.PI * 2 + f.ttl * 0.004;
        g.circle(cx + Math.cos(t) * r * 0.45, cy + Math.sin(t) * r * 0.45, r * 0.62).fill({
          color: 0xb9b3c4,
          alpha: 0.32 * fade,
        });
      }
      g.circle(cx, cy, r * 0.75).fill({ color: 0xc9c4d3, alpha: 0.6 * fade });
    }
    // You always see yourself, even inside smoke.
    const mine = s.players[me];
    if (mine && mine.respawn === 0 && s.fields.length > 0) {
      g.circle(fxToFloat(mine.x), fxToFloat(mine.y), R + 4).stroke({
        width: 2,
        color: colorOf(me, s.players.length),
        alpha: 0.9,
      });
    }
    if (debug && frame.ghost) {
      const R = this.#radius;
      g.circle(frame.ghost.x, frame.ghost.y, R).stroke({
        width: 2,
        color: 0xffd166,
        alpha: frame.ghost.ttl / 24,
      });
    }

    const self = s.players[me];
    const weapon = self ? config.weapons[self.weapon] : undefined;
    const ammo =
      self && weapon
        ? self.equip > 0
          ? `${weapon.name} · drawing…`
          : self.reload > 0
            ? `${weapon.name} · reloading…`
            : `${weapon.name} · ${self.ammo[self.weapon]}/${weapon.magazine}`
        : '';
    const character = self ? config.characters[self.character] : undefined;
    const keys = ['Q', 'E'];
    const abilities =
      self && character
        ? character.abilities
            .map((a, k) => {
              const charges = self.charges[k] ?? 0;
              const wait = charges === 0 ? ` ${Math.ceil((self.recharge[k] ?? 0) / 60)}s` : '';
              const count = a.charges > 1 ? ` ×${charges}` : '';
              return `${keys[k] ?? '?'} ${a.name}${charges > 0 ? count : wait}`;
            })
            .join('  ')
        : '';
    // Team scores: yours first.
    const myTeam = teamOf(me, s.players.length);
    this.#hud.text = `${teamScore(s, myTeam)} : ${teamScore(s, 1 - myTeam)}   ·   ${ammo}`;
    this.#kit.text = character ? `${character.name}   ${abilities}` : '';
    if (!debug) return;

    this.#debug.text = frame.debug.join('\n');
    this.#debug.style.fill = frame.desync ? '#ff6b6b' : '#e8e3ee';
    const sp = this.#spark.clear();
    sp.rect(0, 0, 240, 40).fill({ color: 0x000000, alpha: 0.45 });
    frame.depths.forEach((d, k) => {
      if (d > 0)
        sp.rect(k * 2, 40 - Math.min(d, 12) * 3.3, 2, Math.min(d, 12) * 3.3).fill(0xffd166);
    });
  }
}

function drawFloor(config: ArenaConfig): Graphics {
  const ARENA_W = fxToFloat(config.width);
  const ARENA_H = fxToFloat(config.height);
  const theme = THEMES[config.tileset] ?? (THEMES.concrete as Theme);
  const floor = new Graphics().rect(0, 0, ARENA_W, ARENA_H).fill(theme.floor);
  for (let x = 0; x <= ARENA_W; x += 50) floor.moveTo(x, 0).lineTo(x, ARENA_H);
  for (let y = 0; y <= ARENA_H; y += 50) floor.moveTo(0, y).lineTo(ARENA_W, y);
  floor.stroke({ width: 1, color: theme.grid, alpha: theme.gridAlpha });
  floor.rect(0, 0, ARENA_W, ARENA_H).stroke({ width: 3, color: 0xffffff, alpha: 0.2 });

  // Terrain zones (gameplay lives in the rules; this is only how they look).
  for (const zone of config.zones) {
    const look = ZONES[zone.kind] ?? { fill: 0x8a8494, edge: 0xb3adbd, speck: 0xcfc9d8 };
    const water = zone.kind === 'water';
    const points = zone.polygon.flatMap(([x, y]) => [x, y]);
    floor.poly(points).fill({ color: look.fill, alpha: water ? 0.45 : 0.32 });
    floor.poly(points).stroke({ width: 2, color: look.edge, alpha: 0.35 });
    const xs = zone.polygon.map(([x]) => x);
    const ys = zone.polygon.map(([, y]) => y);
    let seed = 7;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    for (let i = 0; i < 160; i++) {
      const x = Math.min(...xs) + rand() * (Math.max(...xs) - Math.min(...xs));
      const y = Math.min(...ys) + rand() * (Math.max(...ys) - Math.min(...ys));
      if (!pointInPolygon(Math.trunc(x), Math.trunc(y), zone.polygon)) continue;
      if (water) {
        // Short ripples instead of specks.
        const len = 4 + rand() * 8;
        floor
          .moveTo(x, y)
          .lineTo(x + len, y)
          .stroke({ width: 1.2, color: look.speck, alpha: 0.35 });
      } else {
        floor.circle(x, y, 1 + rand() * 1.5).fill({ color: look.speck, alpha: 0.35 });
      }
    }
  }
  for (const wall of config.walls) {
    const [x, y, w, h] = [wall.x, wall.y, wall.w, wall.h].map(fxToFloat) as [
      number,
      number,
      number,
      number,
    ];
    floor.rect(x, y, w, h).fill(theme.wall);
    floor.rect(x, y, w, 4).fill(theme.wallTop);
    theme.wallDetail?.(floor, x, y, w, h);
  }
  return floor;
}
