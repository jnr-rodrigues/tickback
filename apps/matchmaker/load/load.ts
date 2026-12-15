/**
 * Matchmaker load test. Two parts:
 *
 * 1. In-process, on a virtual clock: thousands of players arrive, queue, get
 *    matched, play a 3-minute match, report results (verified by a stand-in)
 *    and queue again. Measures tick cost, wait times and match quality.
 * 2. Over the network: thousands of real WebSocket clients connect to a
 *    running server, say hello and queue at once. Measures how long until
 *    everyone is matched, and the server's memory.
 *
 * Run: pnpm load:matchmaker [players] [wsClients]
 */

import type { AddressInfo } from 'node:net';
import { performance } from 'node:perf_hooks';
import {
  encodeRuns,
  PROTOCOL_VERSION,
  REPLAY_FORMAT,
  REPLAY_VERSION,
  SERVER_PROTOCOL_VERSION,
  type ServerMessage,
} from '@tickback/protocol';
import { WebSocket } from 'ws';
import { type Connection, Matchmaker } from '../src/hub.js';
import { createMatchmakerServer } from '../src/server.js';
import { MemoryStore } from '../src/store.js';

const PLAYERS = Number(process.argv[2] ?? 10_000);
const WS_CLIENTS = Number(process.argv[3] ?? 4_000);
const SECRET = 'load-test-secret-0123456789';

const pct = (xs: number[], p: number) => {
  if (xs.length === 0) return 0;
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] as number;
};
const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(0)} MB`;
/** Heap after a full collection (the script runs with --expose-gc). */
const heap = () => {
  (globalThis as { gc?: () => void }).gc?.();
  return process.memoryUsage().heapUsed;
};

/** Deterministic normal-ish ratings (mean 1500, sd ~300). */
let seed = 42;
const rand = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};
const skill = () => 1500 + (rand() + rand() + rand() + rand() - 2) * 520;

async function inProcess(): Promise<void> {
  let now = 0;
  const store = new MemoryStore();
  const hub = new Matchmaker({
    secret: SECRET,
    store,
    now: () => now,
    random: rand,
    // Stand-in verifier: the winner is encoded in the replay; the real one re-simulates.
    verifier: (replay) => ({
      ok: true,
      winner: (replay.inputs[0]?.[0]?.[0] ?? 1) - 1,
      frames: replay.frames,
    }),
  });

  interface Sim {
    conn: Connection;
    id: string;
    skill: number;
    match: { id: string; seed: number; you: number; ends: number } | null;
  }
  const players: Sim[] = [];
  const waits: number[] = [];
  const gaps: number[] = [];
  const tickCosts: number[] = [];
  let matches = 0;
  let verified = 0;
  const queuedAt = new Map<Sim, number>();

  const spawn = () => {
    const sim = { skill: skill(), match: null } as Sim;
    sim.conn = hub.connect({
      send: (m: ServerMessage) => {
        if (m.t === 'welcome') sim.id = m.you.id;
        if (m.t === 'match') {
          sim.match = { id: m.match, seed: m.seed, you: m.you, ends: now + 180_000 };
          waits.push(now - (queuedAt.get(sim) ?? now));
          if (m.you === 0) {
            matches++;
            const [a, b] = m.players;
            if (a && b) gaps.push(Math.abs(a.rating - b.rating));
          }
        }
        if (m.t === 'match-ended') {
          if (m.reason === 'verified' && sim.match?.you === 0) verified++;
          sim.match = null;
          queuedAt.set(sim, now);
          sim.conn.receive({ t: 'queue', mode: '1v1' });
        }
      },
      close: () => undefined,
    });
    sim.conn.receive({ t: 'hello', v: SERVER_PROTOCOL_VERSION, game: 'arena', build: 1 });
    // Everyone starts as a new player (1500 ± 350): the ratings have to find the hidden skill.
    queuedAt.set(sim, now);
    sim.conn.receive({ t: 'queue', mode: '1v1' });
    players.push(sim);
  };

  const replayFor = (match: NonNullable<Sim['match']>, winner: number) => ({
    format: REPLAY_FORMAT,
    version: REPLAY_VERSION,
    protocol: PROTOCOL_VERSION,
    fingerprint: 1,
    settings: { players: 2, seed: match.seed, inputDelay: 2 },
    inputWords: 1,
    frames: 2,
    inputs: [encodeRuns([winner + 1, winner + 1]), encodeRuns([0, 0])],
    checksums: [],
  });

  const MINUTES = 30;
  const TICK = 250;
  const arrivalEvery = (MINUTES * 0.5 * 60_000) / PLAYERS; // everyone arrives in the first half
  let arrived = 0;
  const heapBefore = heap();
  const wall = performance.now();
  for (now = 0; now < MINUTES * 60_000; now += TICK) {
    while (arrived < PLAYERS && arrived * arrivalEvery <= now) {
      spawn();
      arrived++;
    }
    // Matches that are over: both report; the stronger player usually wins.
    const byMatch = new Map<string, Sim[]>();
    for (const p of players) {
      if (p.match && p.match.ends <= now)
        byMatch.set(p.match.id, [...(byMatch.get(p.match.id) ?? []), p]);
    }
    for (const pair of byMatch.values()) {
      const [x, y] = [...pair].sort((a, b) => (a.match?.you ?? 0) - (b.match?.you ?? 0));
      if (!x?.match || !y) continue;
      const p0 = 1 / (1 + 10 ** ((y.skill - x.skill) / 400));
      const winner = rand() < p0 ? 0 : 1;
      const replay = replayFor(x.match, winner);
      for (const p of [x, y]) p.conn.receive({ t: 'result', match: p.match?.id ?? '', replay });
    }
    const t0 = performance.now();
    hub.tick();
    tickCosts.push(performance.now() - t0);
  }
  const elapsed = performance.now() - wall;
  const stats = hub.stats();

  // How well do ratings track hidden skill after 30 minutes of play?
  const errors = players.map((p) => Math.abs(store.get(`arena:${p.id}`).rating - p.skill));

  console.log(
    `\n## In-process: ${PLAYERS} players, ${MINUTES} virtual minutes, tick every ${TICK} ms\n`,
  );
  console.log('| Metric | Value |\n| --- | --- |');
  console.log(`| Simulated in | ${(elapsed / 1000).toFixed(1)} s of wall time |`);
  console.log(`| Matches formed / verified | ${matches} / ${verified} |`);
  console.log(
    `| Queue wait p50 / p90 / p99 / max | ${(pct(waits, 50) / 1000).toFixed(1)} / ${(pct(waits, 90) / 1000).toFixed(1)} / ${(pct(waits, 99) / 1000).toFixed(1)} / ${(Math.max(...waits) / 1000).toFixed(1)} s |`,
  );
  console.log(
    `| Rating gap p50 / p90 / p99 | ${pct(gaps, 50)} / ${pct(gaps, 90)} / ${pct(gaps, 99)} |`,
  );
  console.log(
    `| Tick cost p50 / p99 / max | ${pct(tickCosts, 50).toFixed(2)} / ${pct(tickCosts, 99).toFixed(2)} / ${Math.max(...tickCosts).toFixed(2)} ms |`,
  );
  console.log(
    `| Rating error vs hidden skill (all start at 1500), p50 / p90 | ${pct(errors, 50).toFixed(0)} / ${pct(errors, 90).toFixed(0)} |`,
  );
  console.log(`| Matches per player | ${((matches * 2) / PLAYERS).toFixed(1)} |`);
  console.log(`| Heap held (players, ratings, queue; after GC) | ${mb(heap() - heapBefore)} |`);
  console.log(`| Still queued at the end | ${stats.queued} |`);
}

async function overNetwork(): Promise<void> {
  const server = createMatchmakerServer({
    version: 'load',
    hub: { secret: SECRET },
    // One machine opens every connection, so lift the per-connection limits.
    ws: { ratePerSecond: 1000, burst: 1000 },
    tickMs: 100,
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/ws`;
  const heapBefore = heap();
  const start = performance.now();
  const connectTimes: number[] = [];
  const matchTimes: number[] = [];
  const sockets: WebSocket[] = [];

  await Promise.all(
    Array.from(
      { length: WS_CLIENTS },
      (_, i) =>
        new Promise<void>((resolve, reject) => {
          const t0 = performance.now();
          const ws = new WebSocket(url);
          sockets.push(ws);
          ws.on('error', reject);
          ws.on('open', () => {
            connectTimes.push(performance.now() - t0);
            ws.send(
              JSON.stringify({
                t: 'hello',
                v: SERVER_PROTOCOL_VERSION,
                game: 'arena',
                build: 1,
                name: `p${i}`,
              }),
            );
          });
          ws.on('message', (data) => {
            const m = JSON.parse(data.toString()) as ServerMessage;
            if (m.t === 'welcome') ws.send(JSON.stringify({ t: 'queue', mode: '1v1' }));
            if (m.t === 'match') {
              matchTimes.push(performance.now() - t0);
              resolve();
            }
          });
        }),
    ),
  );
  const total = performance.now() - start;
  const held = heap() - heapBefore;
  for (const ws of sockets) ws.terminate();
  await new Promise<void>((resolve) => server.close(() => resolve()));

  console.log(`\n## Over WebSocket: ${WS_CLIENTS} clients connecting and queueing at once\n`);
  console.log('| Metric | Value |\n| --- | --- |');
  console.log(`| Everyone matched after | ${(total / 1000).toFixed(2)} s |`);
  console.log(
    `| Connect p50 / p99 | ${pct(connectTimes, 50).toFixed(0)} / ${pct(connectTimes, 99).toFixed(0)} ms |`,
  );
  console.log(
    `| Connect → match p50 / p99 | ${pct(matchTimes, 50).toFixed(0)} / ${pct(matchTimes, 99).toFixed(0)} ms |`,
  );
  console.log(
    `| Heap held after GC (server and all clients in one process) | ${mb(held)}, ~${(held / WS_CLIENTS / 1024).toFixed(0)} KB per connection |`,
  );
}

console.log(`Node ${process.version} on ${process.platform}/${process.arch}`);
await inProcess();
await overNetwork();
