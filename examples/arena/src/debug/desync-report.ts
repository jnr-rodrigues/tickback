import type { Replay } from '@tickback/protocol';
import { PROTOCOL_VERSION } from '@tickback/protocol';
import type { Peer } from '../ui/peer.js';

export interface DesyncReport {
  readonly kind: 'tickback-desync-report';
  readonly version: 1;
  readonly createdAt: string;
  readonly userAgent: string;
  readonly protocol: number;
  readonly fingerprint: number;
  readonly localPlayer: number;
  readonly desync: {
    readonly frame: number;
    readonly local: number;
    readonly remote: number;
  } | null;
  readonly frame: number;
  readonly confirmedFrame: number;
  readonly rttMs: number | null;
  readonly stats: Readonly<Record<string, number>>;
  /** The whole match so far: replaying it locally reproduces this peer's states. */
  readonly replay: Replay;
}

/** Everything needed to investigate a desync, ready to attach to a bug issue. */
export function desyncReport(
  peer: Peer,
  replay: Replay,
  fingerprint: number,
  userAgent: string,
): DesyncReport {
  const s = peer.session;
  return {
    kind: 'tickback-desync-report',
    version: 1,
    createdAt: new Date().toISOString(),
    userAgent,
    protocol: PROTOCOL_VERSION,
    fingerprint: fingerprint >>> 0,
    localPlayer: s.localPlayer,
    desync: s.desync,
    frame: s.frame,
    confirmedFrame: s.confirmedFrame,
    rttMs: Number.isNaN(peer.link.rttMs) ? null : Math.round(peer.link.rttMs),
    stats: { ...s.stats, syncWaits: peer.waits },
    replay,
  };
}
