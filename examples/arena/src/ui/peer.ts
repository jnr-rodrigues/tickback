import type { PeerLink, RollbackSession } from '@tickback/netcode';
import { fxToFloat } from '@tickback/sim';
import type { ArenaState } from '../game/rules.js';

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
