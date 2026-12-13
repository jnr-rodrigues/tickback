import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { conservative, idle, NEW_PLAYER, type Rating, rate, rateTeams } from './glicko2.js';

describe('Glicko-2', () => {
  it('matches the worked example in the Glicko-2 paper', () => {
    const player = { rating: 1500, rd: 200, vol: 0.06 };
    const after = rate(player, [
      { opponent: { rating: 1400, rd: 30, vol: 0.06 }, score: 1 },
      { opponent: { rating: 1550, rd: 100, vol: 0.06 }, score: 0 },
      { opponent: { rating: 1700, rd: 300, vol: 0.06 }, score: 0 },
    ]);
    expect(after.rating).toBeCloseTo(1464.06, 1);
    expect(after.rd).toBeCloseTo(151.52, 1);
    expect(after.vol).toBeCloseTo(0.05999, 4);
  });

  it('only widens the deviation without games, up to the cap', () => {
    const p = { rating: 1700, rd: 50, vol: 0.06 };
    const later = idle(p, 10);
    expect(later.rating).toBe(1700);
    expect(later.rd).toBeGreaterThan(50);
    expect(idle(p, 100_000).rd).toBe(350);
  });

  const rating = fc.record({
    rating: fc.double({ min: 500, max: 2500, noNaN: true }),
    rd: fc.double({ min: 30, max: 350, noNaN: true }),
    vol: fc.double({ min: 0.03, max: 0.1, noNaN: true }),
  });

  it('a winner never loses rating and a loser never gains', () => {
    fc.assert(
      fc.property(rating, rating, (a, b) => {
        expect(rate(a, [{ opponent: b, score: 1 }]).rating).toBeGreaterThanOrEqual(a.rating);
        expect(rate(a, [{ opponent: b, score: 0 }]).rating).toBeLessThanOrEqual(a.rating);
      }),
    );
  });

  it('playing makes the system more sure about a player', () => {
    fc.assert(
      fc.property(rating, rating, fc.constantFrom(0, 0.5, 1), (a, b, score) => {
        // A game always narrows the deviation compared with the same period spent idle.
        const after = rate(a, [{ opponent: b, score }]);
        const idleRd = Math.sqrt(a.rd ** 2 + (after.vol * 173.7178) ** 2);
        expect(after.rd).toBeLessThanOrEqual(idleRd + 1e-9);
      }),
    );
  });

  it('an upset moves ratings more than an expected result', () => {
    const strong: Rating = { rating: 1900, rd: 80, vol: 0.06 };
    const weak: Rating = { rating: 1300, rd: 80, vol: 0.06 };
    const expectedWin = rate(strong, [{ opponent: weak, score: 1 }]).rating - strong.rating;
    const upset = rate(weak, [{ opponent: strong, score: 1 }]).rating - weak.rating;
    expect(upset).toBeGreaterThan(expectedWin * 5);
  });

  it('rates teams against the other team as one opponent', () => {
    const [winners, losers] = rateTeams(
      [
        [NEW_PLAYER, { rating: 1600, rd: 100, vol: 0.06 }],
        [NEW_PLAYER, NEW_PLAYER],
      ],
      [1, 0],
    );
    for (const p of winners) expect(p.rating).toBeGreaterThan(1450);
    expect(winners[0]?.rating).toBeGreaterThan(1500);
    for (const p of losers) expect(p.rating).toBeLessThan(1500);
  });

  it('ranks unsure players conservatively', () => {
    expect(conservative(NEW_PLAYER)).toBe(800);
  });
});
