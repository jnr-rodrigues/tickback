import { fxToFloat, pointInPolygon } from '@tickback/sim';
import { Container, Graphics, Text } from 'pixi.js';
import { trainingYard as config } from '../game/content.js';
import { setPointer } from './input.js';
import type { Peer } from './peer.js';

export const ARENA_W = fxToFloat(config.width);
export const ARENA_H = fxToFloat(config.height);
export const HEADER = 34;
export const COLORS = [0x2fc9d6, 0xff5a4e];
const R = fxToFloat(config.playerRadius);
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

  constructor(title: string, color: number) {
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
    world.addChild(drawFloor(), this.#dynamic, this.#debug, this.#spark, this.#banner);
    this.root.addChild(this.#title, this.#hud, world);

    world.eventMode = 'static';
    world.hitArea = {
      contains: (x: number, y: number) => x >= 0 && y >= 0 && x <= ARENA_W && y <= ARENA_H,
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

  set title(text: string) {
    this.#title.text = text;
  }

  /** A message over the arena (waiting, disconnected...). Empty hides it. */
  set banner(text: string) {
    this.#banner.text = text;
  }

  draw(peer: Peer | null, debug: boolean): void {
    const g = this.#dynamic.clear();
    this.#debug.visible = debug && peer !== null;
    this.#spark.visible = debug && peer !== null;
    if (!peer) {
      this.#hud.text = '';
      return;
    }
    const s = peer.session.state;
    const me = peer.session.localPlayer;

    for (const b of s.bullets) {
      const x = fxToFloat(b.x);
      const y = fxToFloat(b.y);
      g.moveTo(x - fxToFloat(b.vx) * 1.6, y - fxToFloat(b.vy) * 1.6).lineTo(x, y);
      g.stroke({ width: 3, color: COLORS[b.owner] ?? 0xffffff, alpha: 0.9 });
    }
    s.players.forEach((p, i) => {
      if (p.respawn > 0) return;
      const x = fxToFloat(p.x);
      const y = fxToFloat(p.y);
      const a = (p.aim / 65536) * Math.PI * 2;
      const color = COLORS[i] ?? 0xffffff;
      g.moveTo(x, y)
        .lineTo(x + Math.cos(a) * (R + 10), y + Math.sin(a) * (R + 10))
        .stroke({ width: 5, color });
      g.circle(x, y, R).fill(color);
      if (i === me) g.circle(x, y, R + 4).stroke({ width: 2, color: 0xffffff, alpha: 0.5 });
      g.rect(x - 16, y - R - 10, 32, 4).fill({ color: 0x000000, alpha: 0.5 });
      g.rect(x - 16, y - R - 10, (32 * p.hp) / config.maxHp, 4).fill(color);
    });
    if (debug && peer.ghost) {
      g.circle(peer.ghost.x, peer.ghost.y, R).stroke({
        width: 2,
        color: 0xffd166,
        alpha: peer.ghost.ttl / 24,
      });
    }

    const self = s.players[me];
    const foe = s.players[1 - me];
    const ammo = self
      ? self.reload > 0
        ? 'reloading…'
        : `${self.ammo}/${config.weapon.magazine}`
      : '';
    this.#hud.text = `${self?.score ?? 0} : ${foe?.score ?? 0}   ·   ammo ${ammo}`;
    if (!debug) return;

    const st = peer.session.stats;
    const rtt = Number.isNaN(peer.link.rttMs) ? '…' : `${Math.round(peer.link.rttMs)} ms`;
    const desync = peer.session.desync;
    this.#debug.text = [
      `frame ${peer.session.frame} · rtt ${rtt} · input delay ${peer.session.inputDelay}f · sync waits ${peer.waits}`,
      `rollbacks ${st.rollbacks} (last ${st.lastRollbackDepth}f, max ${st.maxRollbackDepth}f) · stalls ${st.stalls}`,
      desync ? `DESYNC at frame ${desync.frame}` : 'in sync: checksums agree',
    ].join('\n');
    this.#debug.style.fill = desync ? '#ff6b6b' : '#e8e3ee';

    const sp = this.#spark.clear();
    sp.rect(0, 0, 240, 40).fill({ color: 0x000000, alpha: 0.45 });
    peer.depths.forEach((d, k) => {
      if (d > 0)
        sp.rect(k * 2, 40 - Math.min(d, 12) * 3.3, 2, Math.min(d, 12) * 3.3).fill(0xffd166);
    });
  }
}

function drawFloor(): Graphics {
  const floor = new Graphics().rect(0, 0, ARENA_W, ARENA_H).fill(0x1c1a24);
  for (let x = 0; x <= ARENA_W; x += 50) floor.moveTo(x, 0).lineTo(x, ARENA_H);
  for (let y = 0; y <= ARENA_H; y += 50) floor.moveTo(0, y).lineTo(ARENA_W, y);
  floor.stroke({ width: 1, color: 0xffffff, alpha: 0.05 });
  floor.rect(0, 0, ARENA_W, ARENA_H).stroke({ width: 3, color: 0xffffff, alpha: 0.2 });

  // Terrain zones (gameplay lives in the rules; this is only how they look).
  for (const zone of config.zones) {
    const points = zone.polygon.flatMap(([x, y]) => [x, y]);
    floor.poly(points).fill({ color: 0xc8a165, alpha: 0.32 });
    floor.poly(points).stroke({ width: 2, color: 0xe2bf83, alpha: 0.35 });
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
      if (pointInPolygon(Math.trunc(x), Math.trunc(y), zone.polygon)) {
        floor.circle(x, y, 1 + rand() * 1.5).fill({ color: 0xe9cf9c, alpha: 0.35 });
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
    floor.rect(x, y, w, h).fill(0x3b3446);
    floor.rect(x, y, w, 4).fill(0x4d4459);
  }
  return floor;
}
