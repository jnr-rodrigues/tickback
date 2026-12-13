import type { AddressInfo } from 'node:net';
import { SERVER_PROTOCOL_VERSION, type ServerMessage } from '@tickback/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createMatchmakerServer } from './server.js';

describe('matchmaker over WebSocket', () => {
  const server = createMatchmakerServer({
    version: 'test',
    hub: { secret: 'test-secret-0123456789' },
    ws: { ratePerSecond: 5, burst: 5 },
    tickMs: 20,
  });
  let url = '';

  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, resolve));
    url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/ws`;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  async function client(name: string) {
    const ws = new WebSocket(url);
    const inbox: ServerMessage[] = [];
    const waiters: (() => void)[] = [];
    ws.on('message', (d) => {
      inbox.push(JSON.parse(d.toString()) as ServerMessage);
      for (const w of waiters.splice(0)) w();
    });
    await new Promise((resolve) => ws.once('open', resolve));
    const send = (m: unknown) => ws.send(typeof m === 'string' ? m : JSON.stringify(m));
    const next = async <T extends ServerMessage['t']>(t: T, timeout = 2000) => {
      const deadline = Date.now() + timeout;
      for (;;) {
        const i = inbox.findIndex((m) => m.t === t);
        if (i >= 0) return inbox.splice(i, 1)[0] as Extract<ServerMessage, { t: T }>;
        if (Date.now() > deadline) throw new Error(`no ${t}; got ${JSON.stringify(inbox)}`);
        await new Promise<void>((r) => {
          waiters.push(r);
          setTimeout(r, 50);
        });
      }
    };
    send({ t: 'hello', v: SERVER_PROTOCOL_VERSION, game: 'arena', build: 1, name });
    await next('welcome');
    return { ws, send, next };
  }

  it('two clients queue, get matched and exchange signals', async () => {
    const a = await client('Ana');
    const b = await client('Bia');
    a.send({ t: 'queue', mode: '1v1' });
    b.send({ t: 'queue', mode: '1v1' });
    const ma = await a.next('match');
    await b.next('match');
    a.send({ t: 'signal', match: ma.match, to: 1 - ma.you, data: { type: 'offer', sdp: 'v=0' } });
    expect((await b.next('signal')).data).toEqual({ type: 'offer', sdp: 'v=0' });
    const health = (await (
      await fetch(url.replace('ws://', 'http://').replace('/ws', '/health'))
    ).json()) as Record<string, number>;
    expect(health).toMatchObject({ online: 2, matches: 1 });
    a.ws.close();
    expect((await b.next('match-ended')).reason).toBe('left');
    b.ws.close();
  });

  it('rejects malformed messages and rate-limits floods', async () => {
    const c = await client('Cid');
    c.send('not json');
    expect((await c.next('error')).code).toBe('bad-message');
    for (let i = 0; i < 12; i++) c.send({ t: 'ping' });
    expect((await c.next('error')).code).toBe('rate-limited');
    c.ws.close();
  });
});
