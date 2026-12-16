import { PeerLink, RollbackSession, SimulatedNetwork } from '@tickback/netcode';
import { fxToFloat } from '@tickback/sim';
import { botInput } from './bot.js';
import {
  BALL_R,
  createState,
  type DeflectState,
  DOWN,
  deflect,
  FIELD_H,
  FIELD_W,
  hashState,
  PADDLE_H,
  PADDLE_W,
  PADDLE_X,
  POINTS_TO_WIN,
  UP,
} from './game.js';
import { runScenarioState } from './scenario.js';

const canvas = document.getElementById('field') as HTMLCanvasElement;
const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
const latency = document.getElementById('latency') as HTMLInputElement;
const latencyOut = document.getElementById('latency-out') as HTMLOutputElement;
const opponent = document.getElementById('opponent') as HTMLSelectElement;
const stats = document.getElementById('stats') as HTMLElement;

const keys = new Set<string>();
addEventListener('keydown', (e) => {
  if (['ArrowUp', 'ArrowDown', 'KeyW', 'KeyS'].includes(e.code)) e.preventDefault();
  keys.add(e.code);
});
addEventListener('keyup', (e) => keys.delete(e.code));

const input = (up: string, down: string) => (keys.has(up) ? UP : 0) | (keys.has(down) ? DOWN : 0);

/**
 * Two rollback sessions on one page, joined by a simulated network: you play
 * the left paddle on session 0; the right paddle (bot or a second player)
 * runs on session 1 and reaches you with the latency you choose.
 */
function newMatch() {
  const net = new SimulatedNetwork({
    latencyMs: Number(latency.value),
    jitterMs: 8,
    lossRate: 0.02,
  });
  const seed = (Math.random() * 2 ** 31) | 0;
  const peers = [0, 1].map((player) => {
    const session = new RollbackSession(deflect, createState(seed), {
      localPlayer: player,
      inputDelay: 2,
    });
    const link = new PeerLink(session, net.createTransport(player), [0, 1]);
    return { session, link };
  });
  return { net, peers };
}

let match = newMatch();
const restart = () => {
  match = newMatch();
};
document.getElementById('restart')?.addEventListener('click', restart);
opponent.addEventListener('change', restart);
latency.addEventListener('input', () => {
  latencyOut.textContent = `${latency.value} ms`;
  match.net.conditions = { ...match.net.conditions, latencyMs: Number(latency.value) };
});
latencyOut.textContent = `${latency.value} ms`;

function tick(): void {
  for (const { session, link } of match.peers) {
    link.update();
    if (link.shouldWait()) continue;
    if (session.canAdvance()) {
      const me = session.localPlayer;
      const bits =
        me === 0
          ? input('KeyW', 'KeyS')
          : opponent.value === 'human'
            ? input('ArrowUp', 'ArrowDown')
            : botInput(session.state, 1, Math.sin(session.frame / 40) * 10);
      link.sendInput(bits);
    }
    session.advance();
  }
  match.net.pump();
}

const SCALE = 3;
canvas.width = fxToFloat(FIELD_W) * SCALE;
canvas.height = fxToFloat(FIELD_H) * SCALE;
const px = (v: number) => fxToFloat(v) * SCALE;

function draw(s: Readonly<DeflectState>): void {
  ctx.fillStyle = '#16141c';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = 'rgba(255,255,255,0.15)';
  ctx.setLineDash([8, 10]);
  ctx.beginPath();
  ctx.moveTo(canvas.width / 2, 0);
  ctx.lineTo(canvas.width / 2, canvas.height);
  ctx.stroke();
  ctx.setLineDash([]);

  const colors = ['#2fc9d6', '#ff5a4e'];
  s.paddles.forEach((y, p) => {
    const x = p === 0 ? PADDLE_X : FIELD_W - PADDLE_X;
    ctx.fillStyle = colors[p] as string;
    ctx.fillRect(px(x - (PADDLE_W >> 1)), px(y - (PADDLE_H >> 1)), px(PADDLE_W), px(PADDLE_H));
  });
  ctx.fillStyle = '#f1edf5';
  ctx.beginPath();
  ctx.arc(px(s.ball.x), px(s.ball.y), px(BALL_R), 0, Math.PI * 2);
  ctx.fill();

  ctx.font = '600 42px system-ui, sans-serif';
  ctx.textAlign = 'center';
  s.score.forEach((points, p) => {
    ctx.fillStyle = colors[p] as string;
    ctx.fillText(String(points), canvas.width / 2 + (p === 0 ? -60 : 60), 54);
  });
  if (s.winner >= 0) {
    ctx.fillStyle = '#f1edf5';
    ctx.font = '600 28px system-ui, sans-serif';
    ctx.fillText(
      s.winner === 0 ? 'You win!' : 'The other side wins',
      canvas.width / 2,
      canvas.height / 2 - 20,
    );
    ctx.font = '16px system-ui, sans-serif';
    ctx.fillText('Restart for another match', canvas.width / 2, canvas.height / 2 + 12);
  }
}

const TICK_MS = 1000 / 60;
let acc = 0;
let last = performance.now();
function frame(now: number): void {
  acc += Math.min(250, now - last);
  last = now;
  while (acc >= TICK_MS) {
    acc -= TICK_MS;
    tick();
  }
  const { session } = match.peers[0] as (typeof match.peers)[number];
  draw(session.state);
  const st = session.stats;
  stats.textContent = `frame ${session.frame} · rollbacks ${st.rollbacks} (max ${st.maxRollbackDepth} frames) · first to ${POINTS_TO_WIN}${session.desync ? ' · DESYNC' : ''}`;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// For the cross-browser determinism check (e2e/deflect.spec.ts).
(window as unknown as { deflect: object }).deflect = {
  runScenario: (frames: number) => hashState(runScenarioState(frames)) >>> 0,
};
