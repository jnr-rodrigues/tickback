import { createHmac } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMatchmakerServer } from './server.js';

describe('matchmaker HTTP routes', () => {
  const readiness = { ready: true };
  const server = createMatchmakerServer(
    { version: 'test', hub: { secret: 'test-secret-0123456789' }, metricsToken: 'sesame' },
    readiness,
  );
  let base = '';
  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  const auth = { headers: { authorization: 'Bearer sesame' } };

  it('protects /metrics and /stats with the token', async () => {
    expect((await fetch(`${base}/metrics`)).status).toBe(401);
    expect(
      (await fetch(`${base}/stats`, { headers: { authorization: 'Bearer nope' } })).status,
    ).toBe(401);
    const metrics = await fetch(`${base}/metrics`, auth);
    expect(metrics.headers.get('content-type')).toContain('text/plain');
    const text = await metrics.text();
    expect(text).toContain('# TYPE tickback_players_online gauge');
    expect(text).toContain('tickback_queue_size{mode="1v1"} 0');
    expect(await (await fetch(`${base}/stats`, auth)).json()).toMatchObject({
      version: 'test',
      online: 0,
      queues: [
        { mode: '1v1', size: 0 },
        { mode: '2v2', size: 0 },
        { mode: '3v3', size: 0 },
      ],
      recent: [],
    });
  });

  it('reports readiness separately from health', async () => {
    expect((await fetch(`${base}/ready`)).status).toBe(200);
    readiness.ready = false;
    expect((await fetch(`${base}/ready`)).status).toBe(503);
    expect((await fetch(`${base}/health`)).status).toBe(200);
    readiness.ready = true;
  });

  it('serves the dashboard with a strict content policy', async () => {
    const page = await fetch(`${base}/dashboard`);
    expect(page.status).toBe(200);
    expect(page.headers.get('content-security-policy')).toContain("script-src 'self'");
    expect(await page.text()).toContain('<script src="/dashboard.js"');
    expect((await fetch(`${base}/dashboard.js`)).headers.get('content-type')).toContain(
      'javascript',
    );
  });
});

describe('ICE servers for invite matches', () => {
  const server = createMatchmakerServer({
    version: 'test',
    hub: {
      secret: 'test-secret-0123456789',
      ice: { turn: ['turn:turn.example.com:3478'], turnSecret: 'turn-secret', ttlSeconds: 600 },
    },
    iceRatePerSecond: 1,
  });
  let base = '';
  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it('hands out STUN and short-lived TURN credentials coturn accepts, to any page', async () => {
    const before = Math.floor(Date.now() / 1000);
    const res = await fetch(`${base}/ice`);
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(res.headers.get('cache-control')).toBe('no-store');
    const { iceServers } = (await res.json()) as {
      iceServers: { urls: string[]; username?: string; credential?: string }[];
    };
    expect(iceServers[0]?.urls[0]).toMatch(/^stun:/);
    const turn = iceServers[1];
    expect(turn?.urls).toEqual(['turn:turn.example.com:3478']);
    const [expiry, label] = (turn?.username ?? '').split(':');
    expect(label).toMatch(/^invite-\d+$/);
    expect(Number(expiry) - before).toBeGreaterThanOrEqual(600);
    expect(Number(expiry) - before).toBeLessThanOrEqual(601);
    const expected = createHmac('sha1', 'turn-secret')
      .update(turn?.username ?? '')
      .digest('base64');
    expect(turn?.credential).toBe(expected);
  });

  it('limits how fast credentials are handed out', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await fetch(`${base}/ice`)).status);
    // A burst of 4 s worth at 1/s; the first test used one of them.
    expect(statuses.filter((s) => s === 200).length).toBeLessThanOrEqual(4);
    expect(statuses).toContain(429);
  });
});

describe('ICE servers with an origin allow-list', () => {
  const server = createMatchmakerServer({
    version: 'test',
    hub: { secret: 'test-secret-0123456789' },
    ws: { origins: ['https://game.example'] },
  });
  let base = '';
  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it('answers only the pages allowed to use the WebSocket', async () => {
    const ok = await fetch(`${base}/ice`, { headers: { origin: 'https://game.example' } });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('access-control-allow-origin')).toBe('https://game.example');
    expect(ok.headers.get('vary')).toBe('origin');
    const other = await fetch(`${base}/ice`, { headers: { origin: 'https://elsewhere.example' } });
    expect(other.status).toBe(403);
    expect((await fetch(`${base}/ice`)).status).toBe(403);
  });
});
