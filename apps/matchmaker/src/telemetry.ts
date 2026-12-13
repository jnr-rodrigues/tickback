import type { MatchEndReason, ServerErrorCode } from '@tickback/protocol';
import { Counter, Gauge, Histogram, Registry } from './metrics.js';

export type LogLevel = 'info' | 'warn' | 'error';
/** One structured event. Never pass tokens, IPs or message bodies. */
export type Logger = (level: LogLevel, event: string, fields?: Record<string, unknown>) => void;

/** JSON lines on stdout (stderr for errors): what log collectors expect. */
export const jsonLogger: Logger = (level, event, fields = {}) => {
  const line = JSON.stringify({ time: new Date().toISOString(), level, event, ...fields });
  if (level === 'error') console.error(line);
  else console.log(line);
};

export const silentLogger: Logger = () => undefined;

export interface LiveStats {
  online: number;
  parties: number;
  matches: number;
  queues: readonly { mode: string; size: number }[];
}

/**
 * Everything the matchmaker reports about itself: Prometheus metrics, log
 * events, and recent outcomes for the dashboard.
 */
export class Telemetry {
  readonly registry = new Registry();
  readonly log: Logger;
  readonly connections: Counter;
  readonly messages: Counter;
  readonly errors: Counter;
  readonly matchesStarted: Counter;
  readonly matchesEnded: Counter;
  readonly queueWait: Histogram;
  readonly ratingGap: Histogram;
  readonly tickSeconds: Histogram;
  readonly verifySeconds: Histogram;
  /** Most recent match outcomes, newest first (for the dashboard). */
  readonly recent: { at: number; mode: string; reason: MatchEndReason; seconds: number }[] = [];

  constructor(live: () => LiveStats, log: Logger = silentLogger) {
    this.log = log;
    const r = this.registry;
    r.add(
      new Gauge('tickback_players_online', 'Players connected and signed in.', () => [
        [{}, live().online],
      ]),
    );
    r.add(new Gauge('tickback_parties', 'Open parties.', () => [[{}, live().parties]]));
    r.add(
      new Gauge('tickback_matches_in_progress', 'Matches not settled yet.', () => [
        [{}, live().matches],
      ]),
    );
    r.add(
      new Gauge('tickback_queue_size', 'Tickets waiting, by mode.', () =>
        live().queues.map((q) => [{ mode: q.mode }, q.size] as const),
      ),
    );
    this.connections = r.add(
      new Counter('tickback_connections_total', 'WebSocket connections opened.'),
    );
    this.messages = r.add(
      new Counter('tickback_messages_total', 'Client messages accepted, by type.'),
    );
    this.errors = r.add(new Counter('tickback_errors_total', 'Errors sent to clients, by code.'));
    this.matchesStarted = r.add(
      new Counter('tickback_matches_started_total', 'Matches formed, by mode.'),
    );
    this.matchesEnded = r.add(
      new Counter('tickback_matches_ended_total', 'Matches ended, by mode and reason.'),
    );
    this.queueWait = r.add(
      new Histogram(
        'tickback_queue_wait_seconds',
        'Time from queueing to a match.',
        [1, 2, 5, 10, 20, 30, 60, 120],
      ),
    );
    this.ratingGap = r.add(
      new Histogram(
        'tickback_match_rating_gap',
        'Rating difference between the two teams.',
        [25, 50, 100, 200, 400, 800],
      ),
    );
    this.tickSeconds = r.add(
      new Histogram(
        'tickback_tick_seconds',
        'Time spent forming matches per tick.',
        [0.0005, 0.001, 0.005, 0.01, 0.05, 0.1],
      ),
    );
    this.verifySeconds = r.add(
      new Histogram(
        'tickback_verify_seconds',
        'Time spent re-simulating replays per match.',
        [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2],
      ),
    );
  }

  error(code: ServerErrorCode): void {
    this.errors.inc({ code });
  }

  matchEnded(mode: string, reason: MatchEndReason, seconds: number, detail?: string): void {
    this.matchesEnded.inc({ mode, reason });
    this.recent.unshift({ at: Date.now(), mode, reason, seconds });
    if (this.recent.length > 50) this.recent.length = 50;
    this.log(reason === 'void' ? 'warn' : 'info', 'match-ended', {
      mode,
      reason,
      seconds,
      ...(detail ? { detail } : {}),
    });
  }
}
