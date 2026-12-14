import type { Rating } from './glicko2.js';

/** A player inside a {@link Ticket}. */
export interface Member {
  /** Stable player id (the server's, not a name). */
  readonly id: string;
  /** Rating used for matching; it is not changed by the queue. */
  readonly rating: Rating;
}

/** A solo player or a party, queued together and always kept on the same team. */
export interface Ticket {
  /** Unique while queued; dequeue with it. */
  readonly id: string;
  /** Everyone in the ticket; they always end up on the same team. */
  readonly members: readonly Member[];
  /** When it joined the queue (ms, from the queue's clock). */
  readonly since: number;
}

/** How a {@link MatchQueue} forms teams and how fast it relaxes the rating gap. */
export interface QueueOptions {
  /** Players per team (1 for 1v1). */
  readonly teamSize?: number;
  /** Rating gap accepted right away. */
  readonly baseWindow?: number;
  /** Extra gap accepted per second of waiting. */
  readonly widenPerSecond?: number;
  /** After this long, a ticket accepts any opponent. */
  readonly anyoneAfterMs?: number;
  /**
   * After this long, a ticket's match may pit its team against a team of a
   * different shape (a duo against two solos). Default 30 s.
   */
  readonly mixedShapesAfterMs?: number;
}

/** A match formed by {@link MatchQueue.tick}. */
export interface Match {
  /** Two teams; each is a list of tickets whose members add up to `teamSize`. */
  readonly teams: readonly [readonly Ticket[], readonly Ticket[]];
}

/** Mean rating of a ticket's members. */
export const ticketRating = (t: Ticket): number =>
  t.members.reduce((s, m) => s + m.rating.rating, 0) / t.members.length;

const size = (t: Ticket) => t.members.length;

/** How many of the closest candidates the team search considers per anchor. */
const SEARCH_POOL = 16;

/**
 * Every way to pick tickets from `pool` (from index `start`, skipping `used`)
 * whose sizes add up to `free`, in pool order; with `want`, only picks whose
 * sizes are exactly that multiset. Picked ids stay in `used` while a result
 * is being looked at.
 */
function* fills(
  free: number,
  pool: readonly Ticket[],
  start: number,
  used: Set<string>,
  want: readonly number[] | null,
): Generator<Ticket[]> {
  if (free === 0) {
    if (!want || want.length === 0) yield [];
    return;
  }
  for (let i = start; i < pool.length; i++) {
    const t = pool[i] as Ticket;
    const n = size(t);
    if (used.has(t.id) || n > free) continue;
    let rest = want;
    if (want) {
      const k = want.indexOf(n);
      if (k < 0) continue;
      rest = [...want.slice(0, k), ...want.slice(k + 1)];
    }
    used.add(t.id);
    try {
      for (const tail of fills(free - n, pool, i + 1, used, rest)) yield [t, ...tail];
    } finally {
      used.delete(t.id);
    }
  }
}

/**
 * Pairs tickets into fair matches. The accepted rating gap widens with
 * waiting time, so strong matches come first and nobody waits forever.
 * Parties meet teams with the same shape first (a duo against a duo),
 * which keeps premade teams from farming solos; once the oldest ticket has
 * waited `mixedShapesAfterMs`, any team that fills up will do, so a party
 * is never stuck waiting for another party of its exact size.
 * Pure: it never reads the clock itself, so tests drive time.
 */
export class MatchQueue {
  /** Players per team. */
  readonly teamSize: number;
  readonly #base: number;
  readonly #widen: number;
  readonly #anyoneAfter: number;
  readonly #mixAfter: number;
  readonly #tickets = new Map<string, Ticket>();

  constructor(options: QueueOptions = {}) {
    this.teamSize = options.teamSize ?? 1;
    this.#base = options.baseWindow ?? 100;
    this.#widen = options.widenPerSecond ?? 20;
    this.#anyoneAfter = options.anyoneAfterMs ?? 60_000;
    this.#mixAfter = options.mixedShapesAfterMs ?? 30_000;
  }

  /** Tickets waiting. */
  get size(): number {
    return this.#tickets.size;
  }

  /** Whether a ticket with this id is waiting. */
  has(id: string): boolean {
    return this.#tickets.has(id);
  }

  /** Adds a ticket. Throws if it cannot ever fit a team or is already queued. */
  enqueue(ticket: Ticket): void {
    if (ticket.members.length === 0 || ticket.members.length > this.teamSize) {
      throw new RangeError(`a ticket needs 1..${this.teamSize} members`);
    }
    if (this.#tickets.has(ticket.id)) throw new Error(`ticket ${ticket.id} is already queued`);
    this.#tickets.set(ticket.id, ticket);
  }

  /** Removes a ticket; returns whether it was queued. */
  dequeue(id: string): boolean {
    return this.#tickets.delete(id);
  }

  /** Rating gap a ticket accepts at `now`. */
  window(t: Ticket, now: number): number {
    const waited = Math.max(0, now - t.since);
    if (waited >= this.#anyoneAfter) return Number.POSITIVE_INFINITY;
    return this.#base + (waited / 1000) * this.#widen;
  }

  /** Forms every match it can at `now`, oldest tickets first, and removes them from the queue. */
  tick(now: number): Match[] {
    const byRating = [...this.#tickets.values()].sort((a, b) => ticketRating(a) - ticketRating(b));
    const oldest = [...byRating].sort((a, b) => a.since - b.since || (a.id < b.id ? -1 : 1));
    const windows = new Map(byRating.map((t) => [t.id, this.window(t, now)]));
    const reach = Math.max(0, ...windows.values());
    const index = new Map(byRating.map((t, i) => [t.id, i]));
    const used = new Set<string>();
    const matches: Match[] = [];

    for (const anchor of oldest) {
      if (used.has(anchor.id)) continue;
      const center = ticketRating(anchor);
      // Candidates nearest in rating first, within the widest window anyone has.
      const near = this.#around(byRating, index.get(anchor.id) as number, center, reach).filter(
        (t) =>
          !used.has(t.id) &&
          t.id !== anchor.id &&
          Math.abs(ticketRating(t) - center) <=
            Math.max(windows.get(anchor.id) as number, windows.get(t.id) as number),
      );
      const match = this.#build(anchor, near, now - anchor.since >= this.#mixAfter);
      if (!match) continue;
      for (const team of match.teams) for (const t of team) used.add(t.id);
      matches.push(match);
    }
    for (const id of used) this.#tickets.delete(id);
    return matches;
  }

  /** Tickets ordered by rating distance from `center`, walking out from position `at`. */
  #around(sorted: readonly Ticket[], at: number, center: number, reach: number): Ticket[] {
    const out: Ticket[] = [];
    let lo = at - 1;
    let hi = at + 1;
    while (lo >= 0 || hi < sorted.length) {
      const l = sorted[lo];
      const h = sorted[hi];
      const dl = l ? center - ticketRating(l) : Number.POSITIVE_INFINITY;
      const dh = h ? ticketRating(h) - center : Number.POSITIVE_INFINITY;
      if (Math.min(dl, dh) > reach) break;
      if (dl <= dh) {
        out.push(l as Ticket);
        lo--;
      } else {
        out.push(h as Ticket);
        hi++;
      }
    }
    return out;
  }

  /**
   * Builds the anchor's team and an opponent team from `near` (closest first).
   * Same-shape opponents are searched first over every way to fill the
   * anchor's team; with `mixed`, any opponents that fill a team will do.
   * The search backtracks, so a valid split is never missed because the
   * closest tickets were taken first (only the closest `SEARCH_POOL` count).
   */
  #build(anchor: Ticket, near: readonly Ticket[], mixed: boolean): Match | null {
    const pool = near.slice(0, SEARCH_POOL);
    const used = new Set<string>([anchor.id]);
    const attempt = (sameShape: boolean): Match | null => {
      for (const rest of fills(this.teamSize - size(anchor), pool, 0, used, null)) {
        // `fills` keeps `rest` in `used` while suspended here.
        const mine = [anchor, ...rest];
        const shape = sameShape ? mine.map(size) : null;
        const theirs = fills(this.teamSize, pool, 0, used, shape).next();
        if (!theirs.done) return { teams: [mine, theirs.value] };
      }
      return null;
    };
    return attempt(true) ?? (mixed ? attempt(false) : null);
  }
}
