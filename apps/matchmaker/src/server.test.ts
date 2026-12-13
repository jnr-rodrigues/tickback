import type { AddressInfo } from 'node:net';
import { PROTOCOL_VERSION } from '@tickback/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMatchmakerServer } from './server.js';

describe('matchmaker server', () => {
  const server = createMatchmakerServer({ version: 'test' });
  let base = '';

  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it('reports health with version and protocol', async () => {
    const res = await fetch(`${base}/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      status: 'ok',
      version: 'test',
      protocol: PROTOCOL_VERSION,
    });
  });

  it('answers 404 for unknown routes', async () => {
    const res = await fetch(`${base}/nope`);
    expect(res.status).toBe(404);
  });
});
