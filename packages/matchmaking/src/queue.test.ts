import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { NEW_PLAYER } from './glicko2.js';
import { MatchQueue, type Ticket } from './queue.js';

const solo = (id: string, rating: number, since = 0): Ticket => ({
  id,
  members: [{ id, rating: { ...NEW_PLAYER, rating } }],
  since,
});
const party = (id: string, ratings: number[], since = 0): Ticket => ({
  id,
  members: ratings.map((rating, i) => ({ id: `${id}.${i}`, rating: { ...NEW_PLAYER, rating } })),
  since,
});
const ids = (m: { teams: readonly (readonly Ticket[])[] }) =>
  m.teams.map((t) => t.map((x) => x.id));

describe('MatchQueue', () => {
  it('pairs close ratings right away and leaves far ones waiting', () => {
    const q = new MatchQueue({ baseWindow: 100, widenPerSecond: 20 });
    for (const t of [solo('a', 1500), solo('b', 1560), solo('c', 2000)]) q.enqueue(t);
    expect(q.tick(0).map(ids)).toEqual([[['a'], ['b']]]);
    expect(q.size).toBe(1);
    expect(q.has('c')).toBe(true);
  });

  it('widens the window with waiting time, then accepts anyone', () => {
    const q = new MatchQueue({ baseWindow: 100, widenPerSecond: 20, anyoneAfterMs: 60_000 });
    q.enqueue(solo('a', 1500));
    q.enqueue(solo('b', 1820));
    expect(q.tick(10_000)).toEqual([]); // window 300 < gap 320
    expect(q.tick(11_000)).toHaveLength(1); // window 320
    q.enqueue(solo('c', 900, 0));
    q.enqueue(solo('d', 2900, 0));
    expect(q.tick(59_999)).toEqual([]);
    expect(q.tick(60_000)).toHaveLength(1);
  });

  it('gives the longest waiter priority and its nearest opponent', () => {
    const q = new MatchQueue({ baseWindow: 200 });
    q.enqueue(solo('new', 1510, 5000));
    q.enqueue(solo('old', 1500, 0));
    q.enqueue(solo('far', 1650, 1000));
    expect(q.tick(5000).map(ids)).toEqual([[['old'], ['new']]]);
  });

  it('matches parties against teams of the same shape first', () => {
    const q = new MatchQueue({ teamSize: 2, baseWindow: 200 });
    q.enqueue(party('duo', [1500, 1500], 0));
    q.enqueue(solo('s1', 1500, 1));
    q.enqueue(solo('s2', 1500, 2));
    expect(q.tick(10)).toEqual([]); // early on, a duo does not meet two solos
    q.enqueue(solo('s3', 1500, 3));
    q.enqueue(party('duo2', [1490, 1510], 4));
    expect(q.tick(10).map(ids)).toEqual([[['duo'], ['duo2']]]); // three solos: not enough for 2v2
    q.enqueue(solo('s4', 1500, 5));
    expect(q.tick(10).map(ids)).toEqual([
      [
        ['s1', 's2'],
        ['s3', 's4'],
      ],
    ]);
  });

  it('lets a party meet a team of another shape after waiting', () => {
    const q = new MatchQueue({ teamSize: 2, baseWindow: 200, mixedShapesAfterMs: 30_000 });
    q.enqueue(party('duo', [1500, 1500], 0));
    q.enqueue(solo('s1', 1500, 1000));
    q.enqueue(solo('s2', 1500, 2000));
    expect(q.tick(29_999)).toEqual([]);
    expect(q.tick(30_000).map(ids)).toEqual([[['duo'], ['s1', 's2']]]);
    expect(q.size).toBe(0);
  });

  it('finds a valid split that taking the closest tickets first would miss', () => {
    const q = new MatchQueue({
      teamSize: 3,
      baseWindow: 1000,
      mixedShapesAfterMs: 30_000,
      anyoneAfterMs: 60_000,
    });
    q.enqueue(solo('s1', 1500, 0));
    q.enqueue(solo('s2', 1501, 0));
    q.enqueue(party('duo', [1400, 1400], 0));
    q.enqueue(party('trio', [1700, 1700, 1700], 0));
    expect(q.tick(10)).toEqual([]);
    const [match] = q.tick(31_000);
    expect(match?.teams.map((t) => t.reduce((n, x) => n + x.members.length, 0))).toEqual([3, 3]);
    expect(q.size).toBe(1);
  });

  it('rejects tickets that can never fit and duplicates', () => {
    const q = new MatchQueue({ teamSize: 2 });
    expect(() => q.enqueue(party('big', [1, 2, 3]))).toThrow(RangeError);
    q.enqueue(solo('a', 1500));
    expect(() => q.enqueue(solo('a', 1500))).toThrow(/already/);
    expect(q.dequeue('a')).toBe(true);
    expect(q.dequeue('a')).toBe(false);
  });

  it('never puts a ticket in two matches, keeps teams full, and matches everyone eventually', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(1, 2, 3),
        fc.array(
          fc.record({
            rating: fc.integer({ min: 800, max: 2400 }),
            size: fc.integer({ min: 1, max: 3 }),
            since: fc.integer({ min: 0, max: 30_000 }),
          }),
          {
            maxLength: 60,
          },
        ),
        (teamSize, raw) => {
          const q = new MatchQueue({
            teamSize,
            anyoneAfterMs: 60_000,
            mixedShapesAfterMs: Number.POSITIVE_INFINITY,
          });
          const mixedQ = new MatchQueue({ teamSize, anyoneAfterMs: 60_000 });
          raw.forEach((r, i) => {
            if (r.size <= teamSize)
              for (const queue of [q, mixedQ])
                queue.enqueue(party(`t${i}`, Array(r.size).fill(r.rating), r.since));
          });
          const seen = new Set<string>();
          for (const now of [30_000, 200_000]) {
            for (const m of q.tick(now)) {
              const shapes = m.teams.map((team) => team.map((t) => t.members.length).sort());
              expect(shapes[0]).toEqual(shapes[1]);
              for (const team of m.teams) {
                expect(team.reduce((s, t) => s + t.members.length, 0)).toBe(teamSize);
                for (const t of team) {
                  expect(seen.has(t.id)).toBe(false);
                  seen.add(t.id);
                }
              }
            }
          }
          const mixedSeen = new Set<string>();
          for (const now of [30_000, 200_000]) {
            for (const m of mixedQ.tick(now)) {
              for (const team of m.teams) {
                expect(team.reduce((s, t) => s + t.members.length, 0)).toBe(teamSize);
                for (const t of team) {
                  expect(mixedSeen.has(t.id)).toBe(false);
                  mixedSeen.add(t.id);
                }
              }
            }
          }
          // Solo queues past the "anyone" time leave at most one player behind.
          if (teamSize === 1) expect(q.size).toBeLessThanOrEqual(1);
        },
      ),
    );
  });
});
