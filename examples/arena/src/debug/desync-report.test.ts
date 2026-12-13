import { PeerLink, ReplayRecorder, RollbackSession, SimulatedNetwork } from '@tickback/netcode';
import { parseReplay } from '@tickback/protocol';
import { describe, expect, it } from 'vitest';
import { trainingYard } from '../game/content.js';
import { arenaGame, createArenaState } from '../game/rules.js';
import { createPeer } from '../ui/peer.js';
import { desyncReport } from './desync-report.js';

describe('desync report', () => {
  it('bundles the desync, the session state and a valid replay', () => {
    const net = new SimulatedNetwork({}, { now: () => 0 });
    const game = arenaGame(trainingYard, 2);
    const session = new RollbackSession(game, createArenaState(trainingYard, 2, 5), {
      localPlayer: 0,
    });
    const peer = createPeer(
      session,
      new PeerLink(session, net.createTransport(0), [0, 1], { now: () => 0 }),
    );
    const recorder = new ReplayRecorder(session, {
      fingerprint: 9,
      settings: { players: 2, seed: 5, inputDelay: 2 },
    });
    session.addRemoteChecksum(0, 1); // the "remote" disagrees about frame 0
    for (let i = 0; i < 5; i++) {
      peer.link.sendInput(0);
      session.addRemoteInput(1, i + 2, 0);
      session.advance();
    }
    const report = desyncReport(peer, recorder.toReplay(), 9, 'test-agent');
    expect(report.kind).toBe('tickback-desync-report');
    expect(report.desync?.frame).toBe(0);
    expect(report.userAgent).toBe('test-agent');
    expect(report.rttMs).toBeNull();
    expect(report.frame).toBe(5);
    expect(parseReplay(JSON.parse(JSON.stringify(report.replay))).frames).toBeGreaterThan(0);
  });
});
