import { runSmoke } from '@tickback/sim';
import { Application, Container, Graphics, Text } from 'pixi.js';

// Exposed for the cross-browser determinism check (e2e/determinism.spec.ts).
declare global {
  interface Window {
    tickback: { runSmoke: typeof runSmoke };
  }
}
window.tickback = { runSmoke };

const ARENA = { w: 800, h: 500 };
const OBSTACLES = [
  { x: 160, y: 110, w: 88, h: 88 },
  { x: 552, y: 300, w: 88, h: 88 },
  { x: 372, y: 40, w: 56, h: 124 },
  { x: 372, y: 336, w: 56, h: 124 },
];

async function start(): Promise<void> {
  const app = new Application();
  await app.init({ resizeTo: window, background: '#16141c', antialias: true });
  document.body.appendChild(app.canvas);

  const arena = new Container();
  app.stage.addChild(arena);

  const floor = new Graphics().rect(0, 0, ARENA.w, ARENA.h).fill(0x1c1a24);
  for (let x = 0; x <= ARENA.w; x += 50) floor.moveTo(x, 0).lineTo(x, ARENA.h);
  for (let y = 0; y <= ARENA.h; y += 50) floor.moveTo(0, y).lineTo(ARENA.w, y);
  floor.stroke({ width: 1, color: 0xffffff, alpha: 0.05 });
  floor.rect(0, 0, ARENA.w, ARENA.h).stroke({ width: 3, color: 0xffffff, alpha: 0.2 });
  arena.addChild(floor);

  const walls = new Graphics();
  for (const o of OBSTACLES) walls.rect(o.x, o.y, o.w, o.h).fill(0x3b3446);
  arena.addChild(walls);

  const label = new Text({
    text: 'tickback · arena example\nengine arrives in v0.1',
    style: { fill: '#f1edf5', fontSize: 22, fontFamily: 'system-ui, sans-serif', align: 'center' },
  });
  label.anchor.set(0.5);
  label.position.set(ARENA.w / 2, ARENA.h / 2);
  arena.addChild(label);

  const fit = (): void => {
    const s = Math.min(app.screen.width / (ARENA.w + 40), app.screen.height / (ARENA.h + 40));
    arena.scale.set(s);
    arena.position.set((app.screen.width - ARENA.w * s) / 2, (app.screen.height - ARENA.h * s) / 2);
  };
  fit();
  app.renderer.on('resize', fit);
}

void start();
