import { PeerLink, RollbackSession, SimulatedNetwork } from '@tickback/netcode';
import { fxToFloat, pointInPolygon, runSmoke } from '@tickback/sim';
import { Application, Container, Graphics, Text } from 'pixi.js';
import { botInput } from './game/bot.js';
import { trainingYard as config } from './game/content.js';
import { encodeInput, radiansToAngle } from './game/input.js';
import { type ArenaState, arenaGame, createArenaState } from './game/rules.js';
import { runScenario } from './game/scenario.js';

// Exposed for the cross-browser determinism check (e2e/determinism.spec.ts).
(window as unknown as { tickback: object }).tickback = { runSmoke, runScenario };

const W = fxToFloat(config.width);
const H = fxToFloat(config.height);
const R = fxToFloat(config.playerRadius);
const COLORS = [0x2fc9d6, 0xff5a4e];
const TICK_MS = 1000 / 60;
const HEADER = 34;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const ui = {
  opponent: $<HTMLSelectElement>('opponent'),
  latency: $<HTMLInputElement>('latency'),
  jitter: $<HTMLInputElement>('jitter'),
  loss: $<HTMLInputElement>('loss'),
  delay: $<HTMLSelectElement>('delay'),
  debug: $<HTMLInputElement>('debug'),
  restart: $<HTMLButtonElement>('restart'),
};

// ---------------------------------------------------------------- input ----
const keys = new Set<string>();
let mouseDown = false;
let mouse: { view: number; x: number; y: number } | null = null;
let p2Aim = radiansToAngle(Math.PI);

addEventListener('keydown', (e) => {
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code))
    e.preventDefault();
  keys.add(e.code);
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());

function humanInput(player: number, state: Readonly<ArenaState>): number {
  if (player === 0) {
    const me = state.players[0];
    let aim = me?.aim ?? 0;
    if (mouse && mouse.view === 0 && me) {
      aim = radiansToAngle(Math.atan2(mouse.y - fxToFloat(me.y), mouse.x - fxToFloat(me.x)));
    }
    return encodeInput({
      up: keys.has('KeyW'),
      down: keys.has('KeyS'),
      left: keys.has('KeyA'),
      right: keys.has('KeyD'),
      fire: mouseDown || keys.has('Space'),
      reload: keys.has('KeyR'),
      aim,
    });
  }
  const up = keys.has('ArrowUp');
  const down = keys.has('ArrowDown');
  const left = keys.has('ArrowLeft');
  const right = keys.has('ArrowRight');
  const dx = (right ? 1 : 0) - (left ? 1 : 0);
  const dy = (down ? 1 : 0) - (up ? 1 : 0);
  if (dx || dy) p2Aim = radiansToAngle(Math.atan2(dy, dx));
  return encodeInput({
    up,
    down,
    left,
    right,
    fire: keys.has('Enter'),
    reload: keys.has('ShiftRight'),
    aim: p2Aim,
  });
}

// ---------------------------------------------------------------- match ----
interface Peer {
  session: RollbackSession<ArenaState>;
  link: PeerLink<ArenaState>;
  depths: number[];
  ghost: { x: number; y: number; ttl: number } | null;
}

let net: SimulatedNetwork;
let peers: Peer[] = [];

function readConditions() {
  return {
    latencyMs: Number(ui.latency.value),
    jitterMs: Number(ui.jitter.value),
    lossRate: Number(ui.loss.value) / 100,
  };
}

function startMatch(): void {
  for (const p of peers) p.link.close();
  net = new SimulatedNetwork(readConditions(), { seed: (Math.random() * 2 ** 31) | 0 });
  const game = arenaGame(config, 2);
  const initial = createArenaState(config, 2, 0x5eed);
  peers = [0, 1].map((player) => {
    const session = new RollbackSession(game, initial, {
      localPlayer: player,
      inputDelay: Number(ui.delay.value),
      maxRollback: 12,
    });
    const link = new PeerLink(session, net.createTransport(player), [0, 1]);
    return { session, link, depths: [], ghost: null };
  });
}

function tick(): void {
  peers.forEach((peer, i) => {
    const s = peer.session;
    const remote = s.state.players[1 - i];
    const before = remote ? { x: fxToFloat(remote.x), y: fxToFloat(remote.y) } : null;
    const rollbacks = s.stats.rollbacks;
    if (s.canAdvance()) {
      const bits =
        i === 1 && ui.opponent.value === 'bot' ? botInput(s.state, 1) : humanInput(i, s.state);
      peer.link.sendInput(bits);
    }
    s.advance();
    const rolled = s.stats.rollbacks !== rollbacks;
    peer.depths.push(rolled ? s.stats.lastRollbackDepth : 0);
    if (peer.depths.length > 120) peer.depths.shift();

    // Visualize corrections: where the opponent was drawn before the rollback moved it.
    const after = s.state.players[1 - i];
    if (rolled && before && after) {
      const jump = Math.hypot(fxToFloat(after.x) - before.x, fxToFloat(after.y) - before.y);
      if (jump > 6) peer.ghost = { ...before, ttl: 24 };
    }
    if (peer.ghost && --peer.ghost.ttl <= 0) peer.ghost = null;
  });
  net.pump();
}

// --------------------------------------------------------------- render ----
interface View {
  root: Container;
  dynamic: Graphics;
  title: Text;
  hud: Text;
  debug: Text;
  spark: Graphics;
}

function createView(index: number): View {
  const root = new Container();
  const title = new Text({
    text: index === 0 ? 'Your screen · player 1' : "Opponent's screen · player 2",
    style: {
      fill: COLORS[index],
      fontSize: 18,
      fontFamily: 'system-ui, sans-serif',
      fontWeight: '600',
    },
  });
  const hud = new Text({
    text: '',
    style: { fill: '#f1edf5', fontSize: 16, fontFamily: 'system-ui, sans-serif' },
  });
  hud.anchor.set(1, 0);
  hud.position.set(W, 4);
  title.position.set(0, 4);
  const world = new Container();
  world.position.set(0, HEADER);

  const floor = new Graphics().rect(0, 0, W, H).fill(0x1c1a24);
  for (let x = 0; x <= W; x += 50) floor.moveTo(x, 0).lineTo(x, H);
  for (let y = 0; y <= H; y += 50) floor.moveTo(0, y).lineTo(W, y);
  floor.stroke({ width: 1, color: 0xffffff, alpha: 0.05 });
  floor.rect(0, 0, W, H).stroke({ width: 3, color: 0xffffff, alpha: 0.2 });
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
  const dynamic = new Graphics();
  const debug = new Text({
    text: '',
    style: {
      fill: '#e8e3ee',
      fontSize: 13,
      fontFamily: 'ui-monospace, Menlo, monospace',
      lineHeight: 17,
    },
  });
  debug.position.set(10, H - 62);
  const spark = new Graphics();
  spark.position.set(W - 250, H - 48);
  world.addChild(floor, dynamic, debug, spark);
  root.addChild(title, hud, world);

  world.eventMode = 'static';
  world.hitArea = { contains: (x: number, y: number) => x >= 0 && y >= 0 && x <= W && y <= H };
  world.on('pointermove', (e) => {
    const p = world.toLocal(e.global);
    mouse = { view: index, x: p.x, y: p.y };
  });
  world.on('pointerdown', (e) => {
    const p = world.toLocal(e.global);
    mouse = { view: index, x: p.x, y: p.y };
    if (index === 0) mouseDown = true;
  });
  return { root, dynamic, title, hud, debug, spark };
}

function drawView(view: View, peer: Peer, index: number): void {
  const s = peer.session.state;
  const g = view.dynamic.clear();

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
    g.rect(x - 16, y - R - 10, 32, 4).fill({ color: 0x000000, alpha: 0.5 });
    g.rect(x - 16, y - R - 10, (32 * p.hp) / config.maxHp, 4).fill(color);
  });
  if (ui.debug.checked && peer.ghost) {
    g.circle(peer.ghost.x, peer.ghost.y, R).stroke({
      width: 2,
      color: 0xffd166,
      alpha: peer.ghost.ttl / 24,
    });
  }

  const me = s.players[index];
  const foe = s.players[1 - index];
  const ammo = me ? (me.reload > 0 ? 'reloading…' : `${me.ammo}/${config.weapon.magazine}`) : '';
  view.hud.text = `${me?.score ?? 0} : ${foe?.score ?? 0}   ·   ammo ${ammo}`;

  view.debug.visible = ui.debug.checked;
  view.spark.visible = ui.debug.checked;
  if (!ui.debug.checked) return;
  const st = peer.session.stats;
  const rtt = Number.isNaN(peer.link.rttMs) ? '…' : `${Math.round(peer.link.rttMs)} ms`;
  const desync = peer.session.desync;
  view.debug.text = [
    `frame ${peer.session.frame} · rtt ${rtt} · input delay ${peer.session.inputDelay}f`,
    `rollbacks ${st.rollbacks} (last ${st.lastRollbackDepth}f, max ${st.maxRollbackDepth}f) · stalls ${st.stalls}`,
    desync ? `DESYNC at frame ${desync.frame}` : 'in sync: checksums agree',
  ].join('\n');
  view.debug.style.fill = desync ? '#ff6b6b' : '#e8e3ee';

  const sp = view.spark.clear();
  sp.rect(0, 0, 240, 40).fill({ color: 0x000000, alpha: 0.45 });
  peer.depths.forEach((d, k) => {
    if (d > 0) sp.rect(k * 2, 40 - Math.min(d, 12) * 3.3, 2, Math.min(d, 12) * 3.3).fill(0xffd166);
  });
}

async function main(): Promise<void> {
  const stage = $<HTMLElement>('stage');
  const app = new Application();
  await app.init({ resizeTo: stage, background: '#16141c', antialias: true });
  stage.appendChild(app.canvas);
  addEventListener('pointerup', () => {
    mouseDown = false;
  });

  const views = [createView(0), createView(1)];
  for (const v of views) app.stage.addChild(v.root);

  const layout = (): void => {
    const sw = app.screen.width;
    const sh = app.screen.height;
    const side = sw / sh > 1.25;
    const cw = side ? sw / 2 : sw;
    const ch = side ? sh : sh / 2;
    const scale = Math.min((cw - 24) / W, (ch - 16) / (H + HEADER));
    views.forEach((v, i) => {
      v.root.scale.set(scale);
      const ox = (side ? i * cw : 0) + (cw - W * scale) / 2;
      const oy = (side ? 0 : i * ch) + (ch - (H + HEADER) * scale) / 2;
      v.root.position.set(ox, oy);
    });
  };
  layout();
  app.renderer.on('resize', layout);

  const outputs = () => {
    const c = readConditions();
    $('latency-out').textContent = `${c.latencyMs} ms`;
    $('jitter-out').textContent = `±${c.jitterMs} ms`;
    $('loss-out').textContent = `${Math.round(c.lossRate * 100)}%`;
    if (net) net.conditions = c;
  };
  for (const el of [ui.latency, ui.jitter, ui.loss]) el.addEventListener('input', outputs);
  ui.delay.addEventListener('change', startMatch);
  ui.restart.addEventListener('click', startMatch);
  startMatch();
  outputs();

  let acc = 0;
  let last = performance.now();
  app.ticker.add(() => {
    const now = performance.now();
    acc += Math.min(250, now - last);
    last = now;
    while (acc >= TICK_MS) {
      acc -= TICK_MS;
      tick();
    }
    views.forEach((v, i) => {
      drawView(v, peers[i] as Peer, i);
    });
  });
}

void main();
