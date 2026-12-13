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
