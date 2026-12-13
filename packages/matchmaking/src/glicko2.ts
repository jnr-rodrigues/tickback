/**
 * Glicko-2 (Mark Glickman, "Example of the Glicko-2 system", 2012).
 * Each match is one rating period; idle time widens the deviation.
 */
export interface Rating {
  /** Display rating, 1500 for a new player. */
  readonly rating: number;
  /** Rating deviation: how unsure we are (350 = unknown). */
  readonly rd: number;
  /** Volatility: how erratic the player's results are. */
  readonly vol: number;
}

/** One game in a rating period: who the player faced and how it went. */
export interface GameResult {
  /** The opponent's rating before the game. */
  readonly opponent: Rating;
  /** 1 = win, 0.5 = draw, 0 = loss. */
  readonly score: number;
}

/** Tuning for {@link rate}; the defaults follow the Glicko-2 paper. */
export interface Glicko2Options {
  /** Constrains volatility changes; 0.3–1.2 in the paper. */
  readonly tau?: number;
  /** Deviation never goes above this. */
  readonly maxRd?: number;
}

/** The rating of a player never seen before: 1500 ± 350, volatility 0.06. */
export const NEW_PLAYER: Rating = { rating: 1500, rd: 350, vol: 0.06 };

const SCALE = 173.7178;
const EPSILON = 0.000001;

const g = (phi: number) => 1 / Math.sqrt(1 + (3 * phi * phi) / (Math.PI * Math.PI));
const expected = (mu: number, muJ: number, phiJ: number) =>
  1 / (1 + Math.exp(-g(phiJ) * (mu - muJ)));

/** The player's rating after one period with these games (none = only the deviation grows). */
export function rate(
  player: Rating,
  games: readonly GameResult[],
  options: Glicko2Options = {},
): Rating {
  const tau = options.tau ?? 0.5;
  const maxRd = options.maxRd ?? NEW_PLAYER.rd;
  const mu = (player.rating - 1500) / SCALE;
  const phi = player.rd / SCALE;
  const sigma = player.vol;

  if (games.length === 0) {
    return { ...player, rd: Math.min(maxRd, Math.sqrt(phi * phi + sigma * sigma) * SCALE) };
  }

  let vInv = 0;
  let sum = 0;
  for (const { opponent, score } of games) {
    const muJ = (opponent.rating - 1500) / SCALE;
    const phiJ = opponent.rd / SCALE;
    const e = expected(mu, muJ, phiJ);
    const gj = g(phiJ);
    vInv += gj * gj * e * (1 - e);
    sum += gj * (score - e);
  }
  const v = 1 / vInv;
  const delta = v * sum;

  // New volatility: Illinois algorithm on f(x) = 0.
  const a = Math.log(sigma * sigma);
  const f = (x: number) => {
    const ex = Math.exp(x);
    const d = phi * phi + v + ex;
    return (ex * (delta * delta - phi * phi - v - ex)) / (2 * d * d) - (x - a) / (tau * tau);
  };
  let A = a;
  let B: number;
  if (delta * delta > phi * phi + v) {
    B = Math.log(delta * delta - phi * phi - v);
  } else {
    let k = 1;
    while (f(a - k * tau) < 0) k++;
    B = a - k * tau;
  }
  let fA = f(A);
  let fB = f(B);
  while (Math.abs(B - A) > EPSILON) {
    const C = A + ((A - B) * fA) / (fB - fA);
    const fC = f(C);
    if (fC * fB <= 0) {
      A = B;
      fA = fB;
    } else {
      fA /= 2;
    }
    B = C;
    fB = fC;
  }
  const vol = Math.exp(A / 2);

  const phiStar = Math.sqrt(phi * phi + vol * vol);
  const phiNew = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / v);
  const muNew = mu + phiNew * phiNew * sum;
  return { rating: muNew * SCALE + 1500, rd: Math.min(maxRd, phiNew * SCALE), vol };
}

/** Deviation growth for `periods` periods without games (call when a player comes back). */
export function idle(player: Rating, periods: number, options: Glicko2Options = {}): Rating {
  let r = player;
  for (let i = 0; i < periods; i++) r = rate(r, [], options);
  return r;
}

/**
 * Team match: each player is rated against the other team as one composite
 * opponent (mean rating, root-mean-square deviation). `scores[t]` is team t's
 * score against the other (two teams).
 */
export function rateTeams(
  teams: readonly [readonly Rating[], readonly Rating[]],
  scores: readonly [number, number],
  options: Glicko2Options = {},
): [Rating[], Rating[]] {
  const composite = (team: readonly Rating[]): Rating => ({
    rating: team.reduce((s, r) => s + r.rating, 0) / team.length,
    rd: Math.sqrt(team.reduce((s, r) => s + r.rd * r.rd, 0) / team.length),
    vol: NEW_PLAYER.vol,
  });
  const [a, b] = teams;
  const ca = composite(a);
  const cb = composite(b);
  return [
    a.map((p) => rate(p, [{ opponent: cb, score: scores[0] }], options)),
    b.map((p) => rate(p, [{ opponent: ca, score: scores[1] }], options)),
  ];
}

/** Conservative skill estimate for leaderboards: rating minus two deviations. */
export const conservative = (r: Rating): number => r.rating - 2 * r.rd;
