import type { PeerLink, RollbackSession } from '@tickback/netcode';
import { fxToFloat } from '@tickback/sim';
import type { ArenaState } from '../game/rules.js';
import type { ViewFrame } from './view.js';

/** One peer's session plus what the debug overlay shows about it. */
export interface Peer {
  readonly session: RollbackSession<ArenaState>;
  readonly link: PeerLink<ArenaState>;
  /** Rollback depth of each recent tick (0 = none), for the graph. */
  readonly depths: number[];
  /** Where an opponent was drawn before a rollback corrected it. */
  ghost: { x: number; y: number; ttl: number } | null;
  /** Ticks skipped by time sync. */
  waits: number;
}

export const createPeer = (
  session: RollbackSession<ArenaState>,
  link: PeerLink<ArenaState>,
): Peer => ({ session, link, depths: [], ghost: null, waits: 0 });

/** One fixed tick: time sync, local input, advance (with rollback), overlay bookkeeping. */
export function tickPeer(peer: Peer, readInput: () => number): void {
  const s = peer.session;
  peer.link.update(); // every tick, even stalled: recovers from network outages
  if (peer.link.shouldWait()) {
    peer.waits++;
    return;
  }
  const foe = s.state.players[1 - s.localPlayer];
  const before = foe ? { x: fxToFloat(foe.x), y: fxToFloat(foe.y) } : null;
  const rollbacks = s.stats.rollbacks;
  if (s.canAdvance()) peer.link.sendInput(readInput());
  s.advance();
  const rolled = s.stats.rollbacks !== rollbacks;
  peer.depths.push(rolled ? s.stats.lastRollbackDepth : 0);
  if (peer.depths.length > 120) peer.depths.shift();

  const after = s.state.players[1 - s.localPlayer];
  if (rolled && before && after) {
    const jump = Math.hypot(fxToFloat(after.x) - before.x, fxToFloat(after.y) - before.y);
    if (jump > 6) peer.ghost = { ...before, ttl: 24 };
  }
  if (peer.ghost && --peer.ghost.ttl <= 0) peer.ghost = null;
}

/** What the view draws for a live peer. */
export function peerFrame(peer: Peer): ViewFrame {
  const s = peer.session;
  const st = s.stats;
  const rtt = Number.isNaN(peer.link.rttMs) ? '…' : `${Math.round(peer.link.rttMs)} ms`;
  return {
    state: s.state,
    me: s.localPlayer,
    depths: peer.depths,
    ghost: peer.ghost,
    desync: s.desync !== null,
    debug: [
      `frame ${s.frame} · rtt ${rtt} · input delay ${s.inputDelay}f · sync waits ${peer.waits}`,
      `rollbacks ${st.rollbacks} (last ${st.lastRollbackDepth}f, max ${st.maxRollbackDepth}f) · stalls ${st.stalls}`,
      s.desync ? `DESYNC at frame ${s.desync.frame}` : 'in sync: checksums agree',
    ],
  };
}
