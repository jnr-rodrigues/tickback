import {
  MatchQueue,
  type Member,
  type QueueOptions,
  rateTeams,
  type Ticket,
} from '@tickback/matchmaking';
import {
  type ClientMessage,
  type IceServer,
  type MatchEndReason,
  type PlayerInfo,
  SERVER_PROTOCOL_VERSION,
  type ServerErrorCode,
  type ServerMessage,
} from '@tickback/protocol';
import { type IceConfig, iceServersFor } from './ice.js';
import { Identity, newPlayerId, type Pick, randomCode, securePick } from './identity.js';
import { MemoryStore, type RatingStore } from './store.js';
import { type Logger, Telemetry } from './telemetry.js';
import { crossCheck, type Verifier } from './verify.js';

/** One connected client, whatever the transport. */
export interface Client {
  send(message: ServerMessage): void;
  close(code?: number, reason?: string): void;
}

export interface Connection {
  receive(message: ClientMessage): void;
  /** The transport closed. */
  closed(): void;
}

export interface MatchmakerOptions {
  readonly secret: string;
  readonly store?: RatingStore;
  /** Queue modes by name. Default: `1v1`, `2v2` and `3v3`. */
  readonly modes?: Readonly<Record<string, QueueOptions & { teamSize: number }>>;
  /** Matches still open after this long end with `timeout`. */
  readonly matchTimeoutMs?: number;
  readonly now?: () => number;
  /** Replaces the crypto source with a seeded one, for tests and the load test only. */
  readonly random?: () => number;
  /**
   * Re-simulates replays to settle results. Without one, matches just end
   * and ratings never change: they only move on verified results.
   */
  readonly verifier?: Verifier;
  /** After the first result (or a player leaving), how long to wait for the others. */
  readonly resultTimeoutMs?: number;
  /** Where log events go (default: nowhere). */
  readonly log?: Logger;
  /** STUN/TURN servers sent with each match. */
  readonly ice?: IceConfig;
  /**
   * Ready check: a found match waits this long for every player to accept
   * before it starts. 0 or unset: matches start right away.
   */
  readonly readyCheckMs?: number;
}

interface Session {
  readonly id: string;
  readonly name: string;
  readonly client: Client;
  readonly game: string;
  readonly build: number;
  party: Party | null;
  /** Queue key and ticket id while queued. */
  queued: { key: string; ticket: string } | null;
  match: Match | null;
  /** The ready check this player is answering, if any. */
  checking: ReadyCheck | null;
  /** What the player shows to others (`look`), if set. */
  look: string | null;
}

/** A found match waiting for everyone to accept. */
interface ReadyCheck {
  readonly id: string;
  readonly mode: string;
  /** The queue the tickets came from (they go back there if the check fails). */
  readonly key: string;
  readonly teams: readonly [readonly Ticket[], readonly Ticket[]];
  /** Players of each ticket. */
  readonly tickets: Map<string, Session[]>;
  readonly players: readonly Session[];
  readonly accepted: Set<string>;
  readonly deadline: number;
}

interface Party {
  readonly code: string;
  readonly game: string;
  readonly build: number;
  members: Session[];
}

export interface Match {
  readonly id: string;
  readonly game: string;
  readonly build: number;
  readonly mode: string;
  readonly seed: number;
  readonly players: readonly Session[];
  readonly teams: readonly [readonly string[], readonly string[]];
  readonly started: number;
  /** Replays received, by player id. */
  readonly results: Map<string, unknown>;
  /** The first player who left before sending a result. */
  quitter: Session | null;
  /** When to settle with whatever results arrived. */
  deadline: number | null;
}

const DEFAULT_MODES = {
  '1v1': { teamSize: 1 },
  '2v2': { teamSize: 2 },
  '3v3': { teamSize: 3 },
} as const;

/**
 * The matchmaker without any network: sessions, parties, queues, matches and
 * signaling relay. The WebSocket layer feeds it validated messages; tests and
 * the load test drive it directly.
 */
export class Matchmaker {
  readonly #identity: Identity;
  readonly #store: RatingStore;
  readonly #modes: Readonly<Record<string, QueueOptions & { teamSize: number }>>;
  readonly #matchTimeout: number;
  readonly #now: () => number;
  readonly #pick: Pick;
  readonly #sessions = new Map<string, Session>();
  readonly #parties = new Map<string, Party>();
  readonly #queues = new Map<
    string,
    { mode: string; queue: MatchQueue; tickets: Map<string, Session[]> }
  >();
  readonly #matches = new Map<string, Match>();
  readonly #checks = new Map<string, ReadyCheck>();
  readonly #readyCheck: number;
  readonly #maxParty: number;
  readonly #verifier: Verifier | null;
  readonly #resultTimeout: number;
  readonly #ice: IceConfig;
  #invites = 0;
  /** Metrics, logs and recent outcomes. */
  readonly telemetry: Telemetry;

  constructor(options: MatchmakerOptions) {
    this.#identity = new Identity(options.secret);
    this.#store = options.store ?? new MemoryStore();
    this.#modes = options.modes ?? DEFAULT_MODES;
    this.#matchTimeout = options.matchTimeoutMs ?? 30 * 60_000;
    this.#now = options.now ?? Date.now;
    // Party codes and match ids must not be guessable: unbiased crypto picks by default.
    const random = options.random;
    this.#pick = random ? (n) => Math.floor(random() * n) : securePick;
    this.#verifier = options.verifier ?? null;
    this.#resultTimeout = options.resultTimeoutMs ?? 30_000;
    this.#ice = options.ice ?? {};
    this.#readyCheck = options.readyCheckMs ?? 0;
    this.telemetry = new Telemetry(() => this.live(), options.log);
    this.#maxParty = Math.max(...Object.values(this.#modes).map((m) => m.teamSize));
  }

  /**
   * ICE servers for a match arranged without the matchmaker (an invite link),
   * so its players can use the TURN relay too. Minted credentials are labelled
   * `invite-<n>` and expire like a match's.
   */
  inviteIceServers(): IceServer[] {
    this.#invites++;
    return iceServersFor(this.#ice, `invite-${this.#invites}`, this.#now());
  }

  /** Live numbers for metrics and the dashboard. */
  live(): {
    online: number;
    parties: number;
    matches: number;
    queues: { mode: string; size: number }[];
  } {
    const byMode = new Map<string, number>(Object.keys(this.#modes).map((m) => [m, 0]));
    for (const q of this.#queues.values())
      byMode.set(q.mode, (byMode.get(q.mode) ?? 0) + q.queue.size);
    return {
      online: this.#sessions.size,
      parties: this.#parties.size,
      matches: this.#matches.size,
      queues: [...byMode].map(([mode, size]) => ({ mode, size })),
    };
  }

  stats(): { online: number; queued: number; parties: number; matches: number } {
    let queued = 0;
    for (const q of this.#queues.values()) queued += q.queue.size;
    return {
      online: this.#sessions.size,
      queued,
      parties: this.#parties.size,
      matches: this.#matches.size,
    };
  }

  get store(): RatingStore {
    return this.#store;
  }

  /** A client connected; nothing is allowed until its `hello`. */
  connect(client: Client): Connection {
    let session: Session | null = null;
    this.telemetry.connections.inc();
    return {
      receive: (m) => {
        this.telemetry.messages.inc({ type: m.t });
        if (m.t === 'ping') return client.send({ t: 'pong', time: this.#now() });
        if (m.t === 'hello') {
          if (session) return this.#error(client, 'bad-message', 'already said hello');
          session = this.#hello(client, m);
          return;
        }
        if (!session) return this.#error(client, 'not-ready', 'say hello first');
        this.#handle(session, m);
      },
      closed: () => {
        if (session && this.#sessions.get(session.id) === session) this.#leave(session);
        session = null;
      },
    };
  }

  /** Forms matches and expires old ones. Call a few times per second. */
  tick(): void {
    const started = performance.now();
    const now = this.#now();
    for (const [key, q] of this.#queues) {
      for (const formed of q.queue.tick(now)) {
        if (this.#readyCheck > 0) this.#holdForCheck(key, q.mode, formed.teams, q.tickets);
        else this.#startMatch(q.mode, formed.teams, q.tickets);
      }
    }
    for (const check of this.#checks.values()) {
      if (now >= check.deadline) this.#failCheck(check, 'expired');
    }
    for (const match of this.#matches.values()) {
      if (match.deadline !== null && now >= match.deadline) this.#settle(match);
      else if (now - match.started > this.#matchTimeout) this.endMatch(match, 'timeout');
    }
    this.telemetry.tickSeconds.observe((performance.now() - started) / 1000);
  }

  #hello(client: Client, m: Extract<ClientMessage, { t: 'hello' }>): Session | null {
    if (m.v !== SERVER_PROTOCOL_VERSION) {
      this.#error(client, 'version-mismatch', `server speaks version ${SERVER_PROTOCOL_VERSION}`);
      client.close(4000, 'version mismatch');
      return null;
    }
    const id = (m.token && this.#identity.verify(m.token)) || newPlayerId();
    const previous = this.#sessions.get(id);
    if (previous) {
      this.#error(previous.client, 'replaced', 'signed in somewhere else');
      this.#leave(previous);
      previous.client.close(4001, 'replaced');
    }
    const session: Session = {
      id,
      name: m.name ?? `Player-${randomCode(4, this.#pick)}`,
      client,
      game: m.game,
      build: m.build,
      party: null,
      queued: null,
      match: null,
      checking: null,
      look: null,
    };
    this.#sessions.set(id, session);
    client.send({
      t: 'welcome',
      v: SERVER_PROTOCOL_VERSION,
      token: this.#identity.issue(id),
      you: this.info(session),
    });
    return session;
  }

  #handle(s: Session, m: ClientMessage) {
    switch (m.t) {
      case 'queue':
        return this.#queue(s, m.mode);
      case 'unqueue':
        return this.#unqueue(s);
      case 'party-create':
        return this.#partyCreate(s);
      case 'party-join':
        return this.#partyJoin(s, m.code.toUpperCase());
      case 'party-leave':
        return this.#partyLeave(s);
      case 'signal':
        return this.#signal(s, m.match, m.to, m.data);
      case 'leave-match':
        if (s.match?.id !== m.match)
          return this.#error(s.client, 'unknown-match', 'not in that match');
        return this.#quit(s, s.match);
      case 'result':
        return this.#result(s, m.match, m.replay);
      case 'ready':
        return this.#ready(s, m.check, m.accept);
      case 'look':
        s.look = m.look;
        // The party sees it right away; matches and checks pick it up when they start.
        if (s.party) this.#partyUpdate(s.party);
        return;
      default:
        return this.#error(s.client, 'bad-message', 'unexpected message');
    }
  }

  /** A player's replay. With a verifier, the match settles once everyone still there sent theirs. */
  #result(s: Session, id: string, replay: unknown) {
    const match = s.match;
    if (!match || match.id !== id)
      return this.#error(s.client, 'unknown-match', 'not in that match');
    if (!this.#verifier || match.results.has(s.id)) return;
    match.results.set(s.id, replay);
    this.#settleWhenReady(match);
  }

  /** A player leaves a match (message or disconnect). Before sending a result, that is a forfeit. */
  #quit(s: Session, match: Match) {
    if (!this.#verifier) return this.endMatch(match, 'left', s);
    s.match = null;
    if (!match.results.has(s.id)) match.quitter ??= s;
    this.#settleWhenReady(match);
  }

  #settleWhenReady(match: Match) {
    const waiting = match.players.filter((p) => p.match === match && !match.results.has(p.id));
    if (waiting.length === 0) this.#settle(match);
    else match.deadline ??= this.#now() + this.#resultTimeout;
  }

  /** Decides the match from the replays: verified result, forfeit, or void. */
  #settle(match: Match) {
    const verifier = this.#verifier;
    if (!verifier || !this.#matches.has(match.id)) return;
    const replays = [...match.results.values()];
    if (replays.length === 0)
      return this.endMatch(match, 'void', undefined, 'nobody sent a result');
    const shared = crossCheck(replays);
    if (!shared.ok) return this.endMatch(match, 'void', undefined, shared.reason);
    if (shared.replay.fingerprint !== match.build) {
      return this.endMatch(match, 'void', undefined, 'replay from another build');
    }
    const verifyStarted = performance.now();
    const verdict = verifier(shared.replay, { seed: match.seed, players: match.players.length });
    this.telemetry.verifySeconds.observe((performance.now() - verifyStarted) / 1000);
    if (!verdict.ok) return this.endMatch(match, 'void', undefined, verdict.reason);

    const teamOf = (player: Session) => (match.teams[0].includes(player.id) ? 0 : 1);
    if (verdict.winner >= 0) {
      if (verdict.winner > 1) return this.endMatch(match, 'void', undefined, 'unknown winner');
      this.#rate(match, verdict.winner);
      return this.endMatch(match, 'verified');
    }
    if (match.quitter) {
      this.#rate(match, 1 - teamOf(match.quitter));
      return this.endMatch(match, 'forfeit');
    }
    return this.endMatch(match, 'void', undefined, 'the match did not finish');
  }

  #rate(match: Match, winningTeam: number) {
    const key = (id: string) => `${match.game}:${id}`;
    const teams = match.teams.map((ids) => ids.map((id) => this.#store.get(key(id)))) as [
      ReturnType<RatingStore['get']>[],
      ReturnType<RatingStore['get']>[],
    ];
    const scores: [number, number] = winningTeam === 0 ? [1, 0] : [0, 1];
    const rated = rateTeams(teams, scores);
    match.teams.forEach((ids, t) => {
      ids.forEach((id, i) => {
        const r = rated[t]?.[i];
        if (r) this.#store.set(key(id), r);
      });
    });
  }

  // Queue

  #queue(s: Session, mode: string) {
    if (s.checking) return this.#error(s.client, 'busy', 'answer the ready check first');
    const options = this.#modes[mode];
    if (!options) return this.#error(s.client, 'unknown-mode', `no mode "${mode}"`);
    const members = s.party ? s.party.members : [s];
    if (s.party && s.party.members[0] !== s)
      return this.#error(s.client, 'not-leader', 'only the party leader can queue');
    if (members.length > options.teamSize) {
      return this.#error(
        s.client,
        'party-too-big',
        `${mode} takes up to ${options.teamSize} per team`,
      );
    }
    if (members.some((p) => p.match))
      return this.#error(s.client, 'busy', 'someone is still in a match');
    this.#unqueue(s, false);

    const key = `${s.game}\u0000${s.build}\u0000${mode}`;
    let q = this.#queues.get(key);
    if (!q) {
      q = { mode, queue: new MatchQueue(options), tickets: new Map() };
      this.#queues.set(key, q);
    }
    const since = this.#now();
    const ticket: Ticket = {
      id: s.party ? `party:${s.party.code}` : s.id,
      members: members.map((p): Member => ({ id: p.id, rating: this.#store.get(this.#key(p)) })),
      since,
    };
    q.queue.enqueue(ticket);
    q.tickets.set(ticket.id, members);
    for (const p of members) {
      p.queued = { key, ticket: ticket.id };
      p.client.send({ t: 'queued', mode, since });
    }
  }

  /** Takes the session's ticket (and its party with it) out of the queue. */
  #unqueue(s: Session, notify = true) {
    // Leaving the queue during a ready check declines it.
    if (s.checking) return this.#ready(s, s.checking.id, false);
    if (!s.queued) return;
    const q = this.#queues.get(s.queued.key);
    const members = q?.tickets.get(s.queued.ticket) ?? [s];
    q?.queue.dequeue(s.queued.ticket);
    q?.tickets.delete(s.queued.ticket);
    for (const p of members) {
      p.queued = null;
      if (notify) p.client.send({ t: 'unqueued' });
    }
  }

  // Parties

  #partyCreate(s: Session) {
    if (s.match || s.checking) return this.#error(s.client, 'busy', 'finish the match first');
    this.#partyLeave(s);
    let code = randomCode(6, this.#pick);
    while (this.#parties.has(code)) code = randomCode(6, this.#pick);
    const party: Party = { code, game: s.game, build: s.build, members: [s] };
    this.#parties.set(code, party);
    s.party = party;
    this.#partyUpdate(party);
  }

  #partyJoin(s: Session, code: string) {
    const party = this.#parties.get(code);
    if (!party || party.game !== s.game || party.build !== s.build) {
      return this.#error(s.client, 'party-not-found', 'no such party for this game version');
    }
    if (party.members.includes(s)) return this.#partyUpdate(party);
    if (party.members.length >= this.#maxParty)
      return this.#error(s.client, 'party-full', 'the party is full');
    if (s.match || s.checking) return this.#error(s.client, 'busy', 'finish the match first');
    if (party.members.some((p) => p.checking))
      return this.#error(s.client, 'busy', 'the party is answering a ready check');
    this.#partyLeave(s);
    this.#unqueue(party.members[0] as Session);
    party.members.push(s);
    s.party = party;
    this.#partyUpdate(party);
  }

  #partyLeave(s: Session) {
    const party = s.party;
    if (!party) return;
    this.#unqueue(s);
    party.members = party.members.filter((p) => p !== s);
    s.party = null;
    s.client.send({ t: 'party-left' });
    if (party.members.length === 0) this.#parties.delete(party.code);
    else this.#partyUpdate(party);
  }

  #partyUpdate(party: Party) {
    const message: ServerMessage = {
      t: 'party',
      code: party.code,
      leader: (party.members[0] as Session).id,
      members: party.members.map((p) => this.info(p)),
    };
    for (const p of party.members) p.client.send(message);
  }

  // Matches

  #startMatch(
    mode: string,
    teams: readonly [readonly Ticket[], readonly Ticket[]],
    tickets: Map<string, Session[]>,
  ) {
    const sides = teams.map((team) => team.flatMap((t) => tickets.get(t.id) ?? [])) as [
      Session[],
      Session[],
    ];
    for (const team of teams) for (const t of team) tickets.delete(t.id);
    const players = [...sides[0], ...sides[1]];
    const now = this.#now();
    for (const team of teams) {
      for (const t of team) {
        for (let i = 0; i < t.members.length; i++)
          this.telemetry.queueWait.observe((now - t.since) / 1000);
      }
    }
    const mean = (team: readonly Ticket[]) => {
      const members = team.flatMap((t) => t.members);
      return members.reduce((sum, m) => sum + m.rating.rating, 0) / Math.max(1, members.length);
    };
    const gap = Math.abs(mean(teams[0]) - mean(teams[1]));
    this.telemetry.ratingGap.observe(gap);
    this.telemetry.matchesStarted.inc({ mode });
    this.telemetry.log('info', 'match-started', {
      mode,
      players: players.length,
      gap: Math.round(gap),
    });
    const first = players[0] as Session;
    const match: Match = {
      id: `m_${randomCode(10, this.#pick)}`,
      game: first.game,
      build: first.build,
      mode,
      seed: this.#pick(0x7fffffff),
      players,
      teams: [sides[0].map((p) => p.id), sides[1].map((p) => p.id)],
      started: this.#now(),
      results: new Map(),
      quitter: null,
      deadline: null,
    };
    this.#matches.set(match.id, match);
    const infos = players.map((p) => this.info(p));
    players.forEach((p, you) => {
      p.queued = null;
      p.match = match;
      p.client.send({
        t: 'match',
        match: match.id,
        mode,
        seed: match.seed,
        players: infos,
        you,
        iceServers: iceServersFor(this.#ice, `${match.id}-${you}`, this.#now()),
      });
    });
  }

  // Ready checks

  #holdForCheck(
    key: string,
    mode: string,
    teams: readonly [readonly Ticket[], readonly Ticket[]],
    queued: Map<string, Session[]>,
  ) {
    const tickets = new Map<string, Session[]>();
    for (const team of teams) {
      for (const t of team) {
        tickets.set(t.id, queued.get(t.id) ?? []);
        queued.delete(t.id);
      }
    }
    const players = teams.flatMap((team) => team.flatMap((t) => tickets.get(t.id) ?? []));
    const check: ReadyCheck = {
      id: `r_${randomCode(10, this.#pick)}`,
      mode,
      key,
      teams,
      tickets,
      players,
      accepted: new Set(),
      deadline: this.#now() + this.#readyCheck,
    };
    this.#checks.set(check.id, check);
    const infos = players.map((p) => this.info(p));
    players.forEach((p, you) => {
      p.queued = null;
      p.checking = check;
      p.client.send({
        t: 'ready-check',
        check: check.id,
        mode,
        players: infos,
        you,
        expiresIn: this.#readyCheck,
      });
    });
  }

  #ready(s: Session, id: string, accept: boolean) {
    const check = s.checking;
    if (!check || check.id !== id)
      return this.#error(s.client, 'unknown-match', 'no such ready check');
    // Too late: the check is over even if the tick has not noticed yet.
    if (this.#now() >= check.deadline) return this.#failCheck(check, 'expired');
    if (!accept) {
      // A decline (or leaving the queue) withdraws an earlier accept.
      check.accepted.delete(s.id);
      return this.#failCheck(check, 'declined');
    }
    check.accepted.add(s.id);
    const accepted = check.players.flatMap((p, i) => (check.accepted.has(p.id) ? [i] : []));
    for (const p of check.players) p.client.send({ t: 'ready-update', check: check.id, accepted });
    if (accepted.length < check.players.length) return;
    this.#checks.delete(check.id);
    for (const p of check.players) p.checking = null;
    this.#startMatch(check.mode, check.teams, check.tickets);
  }

  /**
   * The check failed. Tickets whose players all accepted go back to the
   * queue with their original waiting time; the others leave the queue.
   */
  #failCheck(check: ReadyCheck, outcome: 'declined' | 'expired') {
    if (!this.#checks.delete(check.id)) return;
    const mode = this.#modes[check.mode];
    let q = this.#queues.get(check.key);
    if (!q && mode) {
      q = { mode: check.mode, queue: new MatchQueue(mode), tickets: new Map() };
      this.#queues.set(check.key, q);
    }
    for (const team of check.teams) {
      for (const ticket of team) {
        const members = (check.tickets.get(ticket.id) ?? []).filter(
          (p) => this.#sessions.get(p.id) === p,
        );
        const back =
          q !== undefined &&
          members.length === ticket.members.length &&
          members.every((p) => check.accepted.has(p.id));
        if (back && q) {
          q.queue.enqueue(ticket);
          q.tickets.set(ticket.id, members);
        }
        for (const p of members) {
          p.checking = null;
          p.client.send({ t: 'ready-check-ended', check: check.id, outcome, requeued: back });
          if (back) {
            p.queued = { key: check.key, ticket: ticket.id };
            p.client.send({ t: 'queued', mode: check.mode, since: ticket.since });
          }
        }
      }
    }
  }

  #signal(s: Session, matchId: string, to: number, data: unknown) {
    const match = s.match;
    if (!match || match.id !== matchId)
      return this.#error(s.client, 'unknown-match', 'not in that match');
    const target = match.players[to];
    const from = match.players.indexOf(s);
    if (!target || to === from) return this.#error(s.client, 'bad-message', 'no such player');
    target.client.send({ t: 'signal', match: match.id, from, data });
  }

  /** Ends a match for everyone still in it. `ratings` maps player id → new info, when ratings changed. */
  endMatch(match: Match, reason: MatchEndReason, by?: Session, detail?: string): void {
    if (!this.#matches.delete(match.id)) return;
    this.telemetry.matchEnded(
      match.mode,
      reason,
      Math.round((this.#now() - match.started) / 1000),
      detail,
    );
    for (const p of match.players) {
      if (p.match !== match) continue;
      p.match = null;
      if (p === by && reason === 'left') continue;
      if (this.#sessions.get(p.id) !== p) continue; // gone
      const rated = reason === 'verified' || reason === 'forfeit';
      p.client.send({
        t: 'match-ended',
        match: match.id,
        reason,
        ...(rated ? { rating: this.info(p) } : {}),
        ...(detail ? { detail } : {}),
      });
    }
  }

  matchById(id: string): Match | undefined {
    return this.#matches.get(id);
  }

  // Helpers

  #leave(s: Session) {
    if (s.checking) this.#failCheck(s.checking, 'declined');
    this.#unqueue(s);
    this.#partyLeave(s);
    if (s.match) this.#quit(s, s.match);
    this.#sessions.delete(s.id);
  }

  ratingKey(s: { game: string; id: string }): string {
    return `${s.game}:${s.id}`;
  }

  #key(s: Session): string {
    return this.ratingKey(s);
  }

  info(s: Session): PlayerInfo {
    const r = this.#store.get(this.#key(s));
    return {
      id: s.id,
      name: s.name,
      rating: Math.round(r.rating),
      rd: Math.round(r.rd),
      ...(s.look ? { look: s.look } : {}),
    };
  }

  #error(client: Client, code: ServerErrorCode, message: string) {
    this.telemetry.error(code);
    client.send({ t: 'error', code, message });
  }
}

export type { Session };
