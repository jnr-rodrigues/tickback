import { SERVER_PROTOCOL_VERSION, type ServerMessage } from '@tickback/protocol';
import { describe, expect, it } from 'vitest';
import { type Connection, Matchmaker } from './hub.js';
import type { Verifier } from './verify.js';
import { fakeReplay } from './verify.test.js';

const SECRET = 'test-secret-0123456789';

function setup(
  modes?: ConstructorParameters<typeof Matchmaker>[0]['modes'],
  verifier?: Verifier,
  readyCheckMs?: number,
) {
  let now = 0;
  const hub = new Matchmaker({
    secret: SECRET,
    now: () => now,
    ...(readyCheckMs ? { readyCheckMs } : {}),
    ...(modes ? { modes } : {}),
    ...(verifier ? { verifier } : {}),
  });
  const join = (name: string, extra: { token?: string; build?: number } = {}) => {
    const inbox: ServerMessage[] = [];
    const closes: (number | undefined)[] = [];
    const conn: Connection = hub.connect({
      send: (m) => inbox.push(m),
      close: (c) => closes.push(c),
    });
    conn.receive({
      t: 'hello',
      v: SERVER_PROTOCOL_VERSION,
      game: 'arena',
      build: extra.build ?? 7,
      name,
      ...(extra.token ? { token: extra.token } : {}),
    });
    const last = <T extends ServerMessage['t']>(t: T) =>
      [...inbox].reverse().find((m) => m.t === t) as Extract<ServerMessage, { t: T }> | undefined;
    const welcome = last('welcome');
    return { conn, inbox, closes, last, id: welcome?.you.id ?? '', token: welcome?.token ?? '' };
  };
  return { hub, join, advance: (ms: number) => (now += ms) };
}

describe('Matchmaker', () => {
  it('welcomes with a token that keeps the same player next time', () => {
    const { join } = setup();
    const a = join('Ana');
    expect(a.last('welcome')?.you).toMatchObject({ name: 'Ana', rating: 1500, rd: 350 });
    a.conn.closed();
    const again = join('Ana', { token: a.token });
    expect(again.id).toBe(a.id);
    const forged = join('Eve', { token: `${a.id}.forged` });
    expect(forged.id).not.toBe(a.id);
  });

  it('refuses other versions and anything before hello', () => {
    const { hub } = setup();
    const inbox: ServerMessage[] = [];
    const closes: number[] = [];
    const conn = hub.connect({ send: (m) => inbox.push(m), close: (c) => closes.push(c ?? 0) });
    conn.receive({ t: 'queue', mode: '1v1' });
    conn.receive({ t: 'ping' });
    conn.receive({ t: 'hello', v: 999, game: 'arena', build: 1 });
    expect(inbox.map((m) => (m.t === 'error' ? m.code : m.t))).toEqual([
      'not-ready',
      'pong',
      'version-mismatch',
    ]);
    expect(closes).toEqual([4000]);
  });

  it('matches two queued players of the same build and relays signaling between them', () => {
    const { hub, join, advance } = setup();
    const a = join('Ana');
    const b = join('Bia');
    const other = join('Old build', { build: 6 });
    for (const p of [a, b, other]) {
      p.conn.receive({ t: 'queue', mode: '1v1' });
      advance(1); // the longest waiter becomes player 0
    }
    hub.tick();
    const ma = a.last('match');
    const mb = b.last('match');
    expect(ma).toMatchObject({ mode: '1v1', you: 0 });
    expect(mb).toMatchObject({ match: ma?.match, you: 1, seed: ma?.seed });
    expect(ma?.players.map((p) => p.name)).toEqual(['Ana', 'Bia']);
    expect(other.last('match')).toBeUndefined();
    expect(hub.stats()).toMatchObject({ online: 3, queued: 1, matches: 1 });

    a.conn.receive({ t: 'signal', match: ma?.match ?? '', to: 1, data: { sdp: 'offer' } });
    expect(b.last('signal')).toEqual({
      t: 'signal',
      match: ma?.match,
      from: 0,
      data: { sdp: 'offer' },
    });
    a.conn.receive({ t: 'signal', match: ma?.match ?? '', to: 0, data: 1 });
    expect(a.last('error')?.code).toBe('bad-message');
    other.conn.receive({ t: 'signal', match: ma?.match ?? '', to: 0, data: 1 });
    expect(other.last('error')?.code).toBe('unknown-match');
  });

  it('a player leaving ends the match for the other one; busy players cannot queue', () => {
    const { hub, join } = setup();
    const a = join('Ana');
    const b = join('Bia');
    a.conn.receive({ t: 'queue', mode: '1v1' });
    b.conn.receive({ t: 'queue', mode: '1v1' });
    hub.tick();
    const id = a.last('match')?.match ?? '';
    a.conn.receive({ t: 'queue', mode: '1v1' });
    expect(a.last('error')?.code).toBe('busy');
    a.conn.closed();
    expect(b.last('match-ended')).toMatchObject({ match: id, reason: 'left' });
    expect(hub.stats()).toMatchObject({ online: 1, matches: 0 });
  });

  it('unqueue and disconnect take players out of the queue', () => {
    const { hub, join } = setup();
    const a = join('Ana');
    a.conn.receive({ t: 'queue', mode: '1v1' });
    expect(a.last('queued')).toMatchObject({ mode: '1v1', since: 0 });
    a.conn.receive({ t: 'unqueue' });
    expect(a.last('unqueued')).toBeDefined();
    a.conn.receive({ t: 'queue', mode: 'nope' });
    expect(a.last('error')?.code).toBe('unknown-mode');
    a.conn.receive({ t: 'queue', mode: '1v1' });
    a.conn.closed();
    const b = join('Bia');
    b.conn.receive({ t: 'queue', mode: '1v1' });
    hub.tick();
    expect(b.last('match')).toBeUndefined();
  });

  it('parties: join by code, queue together through the leader, same-shape opponents only', () => {
    const { hub, join, advance } = setup({ '1v1': { teamSize: 1 }, '2v2': { teamSize: 2 } });
    const [a, b, c, d, e] = ['A', 'B', 'C', 'D', 'E'].map((n) => join(n)) as ReturnType<
      ReturnType<typeof setup>['join']
    >[];
    if (!a || !b || !c || !d || !e) throw new Error('setup');
    a.conn.receive({ t: 'party-create' });
    const code = a.last('party')?.code ?? '';
    expect(code).toMatch(/^[A-Z2-9]{6}$/);
    b.conn.receive({ t: 'party-join', code: code.toLowerCase() });
    expect(a.last('party')?.members.map((m) => m.name)).toEqual(['A', 'B']);
    c.conn.receive({ t: 'party-join', code });
    expect(c.last('error')?.code).toBe('party-full');
    b.conn.receive({ t: 'queue', mode: '2v2' });
    expect(b.last('error')?.code).toBe('not-leader');
    a.conn.receive({ t: 'queue', mode: '1v1' });
    expect(a.last('error')?.code).toBe('party-too-big');
    a.conn.receive({ t: 'queue', mode: '2v2' });
    expect(b.last('queued')?.mode).toBe('2v2');
    advance(1);

    for (const p of [c, d]) p.conn.receive({ t: 'queue', mode: '2v2' });
    hub.tick();
    expect(a.last('match')).toBeUndefined(); // two solos are not a duo

    d.conn.receive({ t: 'unqueue' });
    d.conn.receive({ t: 'party-create' });
    e.conn.receive({ t: 'party-join', code: d.last('party')?.code ?? '' });
    d.conn.receive({ t: 'queue', mode: '2v2' });
    hub.tick();
    const m = a.last('match');
    expect(m?.players.map((p) => p.name)).toEqual(['A', 'B', 'D', 'E']);
    expect(e.last('match')?.you).toBe(3);

    // Leaving the party: the leader passes on, the queue entry goes away.
    hub.endMatch(
      hub.matchById(m?.match ?? '') as NonNullable<ReturnType<typeof hub.matchById>>,
      'void',
    );
    a.conn.receive({ t: 'queue', mode: '2v2' });
    a.conn.receive({ t: 'party-leave' });
    expect(b.last('unqueued')).toBeDefined();
    expect(b.last('party')).toMatchObject({ leader: b.id });
    expect(a.last('party-left')).toBeDefined();
  });

  it('shares what each player shows (look) with the party and in matches', () => {
    const { hub, join } = setup({ '1v1': { teamSize: 1 }, '2v2': { teamSize: 2 } });
    const [a, b, c, d] = ['A', 'B', 'C', 'D'].map((n) => join(n)) as ReturnType<
      ReturnType<typeof setup>['join']
    >[];
    if (!a || !b || !c || !d) throw new Error('setup');
    a.conn.receive({ t: 'party-create' });
    b.conn.receive({ t: 'party-join', code: a.last('party')?.code ?? '' });
    b.conn.receive({ t: 'look', look: 'bigorna' });
    expect(a.last('party')?.members.map((m) => m.look)).toEqual([undefined, 'bigorna']);
    a.conn.receive({ t: 'look', look: 'kunai' });
    a.conn.receive({ t: 'queue', mode: '2v2' });
    c.conn.receive({ t: 'party-create' });
    d.conn.receive({ t: 'party-join', code: c.last('party')?.code ?? '' });
    c.conn.receive({ t: 'queue', mode: '2v2' });
    hub.tick();
    // By name: which party comes first in the match depends on queue order.
    const looks = Object.fromEntries((c.last('match')?.players ?? []).map((p) => [p.name, p.look]));
    expect(looks).toMatchObject({ A: 'kunai', B: 'bigorna' });
  });

  describe('ready check', () => {
    const modes = { '1v1': { teamSize: 1 }, '2v2': { teamSize: 2 } };

    it('starts the match once everyone accepts', () => {
      const { hub, join, advance } = setup(modes, undefined, 10_000);
      const [a, b] = [join('Ana'), join('Bia')];
      for (const p of [a, b]) {
        p.conn.receive({ t: 'queue', mode: '1v1' });
        advance(1); // the longest waiter comes first
      }
      hub.tick();
      const check = a.last('ready-check');
      expect(check).toMatchObject({ mode: '1v1', you: 0, expiresIn: 10_000 });
      expect(a.last('match')).toBeUndefined();
      a.conn.receive({ t: 'ready', check: check?.check ?? '', accept: true });
      expect(b.last('ready-update')?.accepted).toEqual([0]);
      b.conn.receive({ t: 'queue', mode: '1v1' });
      expect(b.last('error')?.code).toBe('busy');
      b.conn.receive({ t: 'ready', check: check?.check ?? '', accept: true });
      expect(a.last('match')).toMatchObject({ mode: '1v1', you: 0 });
      expect(hub.stats()).toMatchObject({ matches: 1, queued: 0 });
    });

    it('a decline sends the others back to the queue with their place, and the decliner out', () => {
      const { hub, join, advance } = setup(modes, undefined, 10_000);
      const [a, b] = [join('Ana'), join('Bia')];
      a.conn.receive({ t: 'queue', mode: '1v1' });
      advance(500);
      b.conn.receive({ t: 'queue', mode: '1v1' });
      hub.tick();
      const id = a.last('ready-check')?.check ?? '';
      a.conn.receive({ t: 'ready', check: id, accept: true });
      b.conn.receive({ t: 'ready', check: id, accept: false });
      expect(a.last('ready-check-ended')).toMatchObject({ outcome: 'declined', requeued: true });
      expect(a.last('queued')).toMatchObject({ mode: '1v1', since: 0 });
      expect(b.last('ready-check-ended')).toMatchObject({ requeued: false });
      expect(hub.stats()).toMatchObject({ queued: 1, matches: 0 });
      // Someone new comes: Ana (who kept her place) is matched again.
      const c = join('Caio');
      c.conn.receive({ t: 'queue', mode: '1v1' });
      hub.tick();
      expect(c.last('ready-check')?.players.map((p) => p.name)).toEqual(['Ana', 'Caio']);
    });

    it('when time runs out, only those who accepted go back; a party goes back only whole', () => {
      const { hub, join, advance } = setup(modes, undefined, 10_000);
      const [a, b, c, d] = ['A', 'B', 'C', 'D'].map((n) => join(n)) as ReturnType<
        ReturnType<typeof setup>['join']
      >[];
      if (!a || !b || !c || !d) throw new Error('setup');
      a.conn.receive({ t: 'party-create' });
      b.conn.receive({ t: 'party-join', code: a.last('party')?.code ?? '' });
      a.conn.receive({ t: 'queue', mode: '2v2' });
      c.conn.receive({ t: 'party-create' });
      d.conn.receive({ t: 'party-join', code: c.last('party')?.code ?? '' });
      c.conn.receive({ t: 'queue', mode: '2v2' });
      hub.tick();
      const id = a.last('ready-check')?.check ?? '';
      for (const p of [a, c, d]) p.conn.receive({ t: 'ready', check: id, accept: true });
      advance(10_000);
      hub.tick();
      expect(c.last('ready-check-ended')).toMatchObject({ outcome: 'expired', requeued: true });
      expect(d.last('ready-check-ended')).toMatchObject({ requeued: true });
      // B never answered: the whole party A+B is out of the queue.
      expect(a.last('ready-check-ended')).toMatchObject({ requeued: false });
      expect(b.last('ready-check-ended')).toMatchObject({ requeued: false });
      expect(hub.stats()).toMatchObject({ queued: 1 });
    });

    it('an accept that comes late, or is taken back by leaving the queue, does not count', () => {
      const { hub, join, advance } = setup(modes, undefined, 10_000);
      const [a, b] = [join('Ana'), join('Bia')];
      for (const p of [a, b]) p.conn.receive({ t: 'queue', mode: '1v1' });
      hub.tick();
      const id = a.last('ready-check')?.check ?? '';
      a.conn.receive({ t: 'ready', check: id, accept: true });
      a.conn.receive({ t: 'unqueue' });
      expect(a.last('ready-check-ended')).toMatchObject({ outcome: 'declined', requeued: false });
      expect(b.last('ready-check-ended')).toMatchObject({ requeued: false });
      // Again, and Bia answers after the deadline: no match, the check just expires.
      for (const p of [a, b]) p.conn.receive({ t: 'queue', mode: '1v1' });
      hub.tick();
      const again = a.last('ready-check')?.check ?? '';
      a.conn.receive({ t: 'ready', check: again, accept: true });
      advance(10_000);
      b.conn.receive({ t: 'ready', check: again, accept: true });
      expect(a.last('match')).toBeUndefined();
      expect(a.last('ready-check-ended')).toMatchObject({ outcome: 'expired', requeued: true });
    });

    it('leaving or disconnecting during the check counts as a decline', () => {
      const { hub, join } = setup(modes, undefined, 10_000);
      const [a, b] = [join('Ana'), join('Bia')];
      for (const p of [a, b]) p.conn.receive({ t: 'queue', mode: '1v1' });
      hub.tick();
      const id = a.last('ready-check')?.check ?? '';
      a.conn.receive({ t: 'ready', check: id, accept: true });
      b.conn.closed();
      expect(a.last('ready-check-ended')).toMatchObject({ outcome: 'declined', requeued: true });
      a.conn.receive({ t: 'ready', check: id, accept: true });
      expect(a.last('error')?.code).toBe('unknown-match');
    });
  });

  it('signing in again replaces the old connection', () => {
    const { join } = setup();
    const a = join('Ana');
    const again = join('Ana', { token: a.token });
    expect(a.last('error')?.code).toBe('replaced');
    expect(a.closes).toEqual([4001]);
    expect(again.id).toBe(a.id);
  });

  it('times out matches that never finish', () => {
    const { hub, join, advance } = setup();
    const a = join('Ana');
    const b = join('Bia');
    a.conn.receive({ t: 'queue', mode: '1v1' });
    b.conn.receive({ t: 'queue', mode: '1v1' });
    hub.tick();
    advance(31 * 60_000);
    hub.tick();
    expect(a.last('match-ended')?.reason).toBe('timeout');
  });

  describe('results', () => {
    /** Verifier stand-in: player 1's last input is the winner + 1 (0 = nobody yet; 100 = broken). */
    const verifier: Verifier = (replay) => {
      const runs = replay.inputs[0] ?? [];
      const last = (runs[runs.length - 1]?.[0] ?? 0) - 1;
      return last === 99
        ? { ok: false, reason: 'diverged at frame 3' }
        : { ok: true, winner: last, frames: replay.frames };
    };

    function matched() {
      const t = setup(undefined, verifier);
      const a = t.join('Ana');
      t.advance(1);
      const b = t.join('Bia');
      a.conn.receive({ t: 'queue', mode: '1v1' });
      t.advance(1);
      b.conn.receive({ t: 'queue', mode: '1v1' });
      t.hub.tick();
      const m = a.last('match');
      if (!m) throw new Error('no match');
      // The server picks the build from the hello (7) and its own seed.
      const replay = (winner: number, frames = 4) =>
        fakeReplay([[...Array(frames - 1).fill(0), winner + 1], Array(frames).fill(5)], {
          fingerprint: 7,
          settings: { players: 2, seed: m.seed, inputDelay: 2, options: [1, 5] },
        });
      return { ...t, a, b, id: m.match, replay };
    }

    it('updates ratings only when both replays agree and the game confirms a winner', () => {
      const { a, b, id, replay, hub } = matched();
      a.conn.receive({ t: 'result', match: id, replay: replay(0) });
      expect(a.last('match-ended')).toBeUndefined(); // waits for the other side
      b.conn.receive({ t: 'result', match: id, replay: replay(0) });
      const ended = a.last('match-ended');
      expect(ended).toMatchObject({ reason: 'verified' });
      expect(ended?.rating?.rating).toBeGreaterThan(1500);
      expect(b.last('match-ended')?.rating?.rating).toBeLessThan(1500);
      expect(hub.stats().matches).toBe(0);
    });

    it('voids the match when the replays disagree, and ratings stay put', () => {
      const { a, b, id, replay } = matched();
      a.conn.receive({ t: 'result', match: id, replay: replay(0) });
      b.conn.receive({ t: 'result', match: id, replay: replay(1) });
      expect(a.last('match-ended')).toMatchObject({
        reason: 'void',
        detail: 'inputs of player 1 differ at frame 3',
      });
      expect(a.last('match-ended')?.rating).toBeUndefined();
      a.conn.receive({ t: 'queue', mode: '1v1' }); // free to play again
      expect(a.last('queued')).toBeDefined();
    });

    it('voids when the game cannot re-simulate the replay', () => {
      const { a, b, id, replay } = matched();
      a.conn.receive({ t: 'result', match: id, replay: replay(99) });
      b.conn.receive({ t: 'result', match: id, replay: replay(99) });
      expect(b.last('match-ended')).toMatchObject({
        reason: 'void',
        detail: 'diverged at frame 3',
      });
    });

    it('a player who leaves before the end forfeits, once the other proves the match', () => {
      const { a, b, id, replay } = matched();
      b.conn.closed();
      expect(a.last('match-ended')).toBeUndefined();
      a.conn.receive({ t: 'result', match: id, replay: replay(-1) });
      expect(a.last('match-ended')).toMatchObject({ reason: 'forfeit' });
      expect(a.last('match-ended')?.rating?.rating).toBeGreaterThan(1500);
    });

    it('leaving after sending a result is not a forfeit', () => {
      const { a, b, id, replay } = matched();
      b.conn.receive({ t: 'result', match: id, replay: replay(1) });
      b.conn.receive({ t: 'leave-match', match: id });
      a.conn.receive({ t: 'result', match: id, replay: replay(1) });
      expect(a.last('match-ended')).toMatchObject({ reason: 'verified' });
      expect(a.last('match-ended')?.rating?.rating).toBeLessThan(1500);
    });

    it('settles with what arrived when the others never answer', () => {
      const { a, id, replay, advance, hub } = matched();
      a.conn.receive({ t: 'result', match: id, replay: replay(0) });
      advance(30_000);
      hub.tick();
      expect(a.last('match-ended')).toMatchObject({ reason: 'verified' });
    });

    it('a match nobody finished is void', () => {
      const { a, b, id, replay } = matched();
      a.conn.receive({ t: 'result', match: id, replay: replay(-1) });
      b.conn.receive({ t: 'result', match: id, replay: replay(-1) });
      expect(a.last('match-ended')).toMatchObject({
        reason: 'void',
        detail: 'the match did not finish',
      });
    });

    it('rejects a replay from another build', () => {
      const { a, b, id, replay } = matched();
      const other = { ...replay(0), fingerprint: 8 };
      a.conn.receive({ t: 'result', match: id, replay: other });
      b.conn.receive({ t: 'result', match: id, replay: other });
      expect(a.last('match-ended')).toMatchObject({
        reason: 'void',
        detail: 'replay from another build',
      });
    });
  });

  it('without a verifier, results change nothing', () => {
    const { hub, join } = setup();
    const a = join('Ana');
    const b = join('Bia');
    a.conn.receive({ t: 'queue', mode: '1v1' });
    b.conn.receive({ t: 'queue', mode: '1v1' });
    hub.tick();
    const id = a.last('match')?.match ?? '';
    a.conn.receive({ t: 'result', match: id, replay: {} });
    a.conn.receive({ t: 'leave-match', match: id });
    expect(b.last('match-ended')).toMatchObject({ reason: 'left' });
    expect(b.last('match-ended')?.rating).toBeUndefined();
  });

  it('reports metrics and logs for queues, matches and errors', () => {
    const logs: string[] = [];
    let now = 0;
    const hub = new Matchmaker({
      secret: SECRET,
      now: () => now,
      log: (_level, event) => logs.push(event),
    });
    const clients = ['Ana', 'Bia'].map((name) => {
      const inbox: ServerMessage[] = [];
      const conn = hub.connect({ send: (m) => inbox.push(m), close: () => undefined });
      conn.receive({ t: 'hello', v: SERVER_PROTOCOL_VERSION, game: 'arena', build: 1, name });
      return { conn, inbox };
    });
    clients[0]?.conn.receive({ t: 'queue', mode: '1v1' });
    expect(hub.live().queues).toEqual([
      { mode: '1v1', size: 1 },
      { mode: '2v2', size: 0 },
      { mode: '3v3', size: 0 },
    ]);
    now = 4000;
    clients[1]?.conn.receive({ t: 'queue', mode: '1v1' });
    clients[1]?.conn.receive({ t: 'queue', mode: 'nope' });
    hub.tick();
    clients[0]?.conn.closed();

    const t = hub.telemetry;
    expect(t.connections.get()).toBe(2);
    expect(t.messages.get({ type: 'queue' })).toBe(3);
    expect(t.errors.get({ code: 'unknown-mode' })).toBe(1);
    expect(t.matchesStarted.get({ mode: '1v1' })).toBe(1);
    expect(t.matchesEnded.get({ mode: '1v1', reason: 'left' })).toBe(1);
    expect(t.queueWait.count()).toBe(2);
    expect(t.tickSeconds.count()).toBe(1);
    expect(t.recent[0]).toMatchObject({ mode: '1v1', reason: 'left' });
    expect(logs).toEqual(['match-started', 'match-ended']);
    const text = t.registry.render();
    expect(text).toContain('tickback_players_online 1');
    expect(text).toContain('tickback_queue_wait_seconds_bucket{le="5"} 2');
  });
});
