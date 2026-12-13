import {
  type NetworkConditions,
  PeerLink,
  ReplayRecorder,
  RollbackSession,
  SimulatedNetwork,
} from '@tickback/netcode';
import { APP, fingerprint } from '../build.js';
import { botInput } from '../game/bot.js';
import { trainingYard as config } from '../game/content.js';
import { type ArenaState, arenaGame, createArenaState } from '../game/rules.js';
import { arrowsInput, wasdInput } from '../ui/input.js';
import { createPeer, type Peer, tickPeer } from '../ui/peer.js';

/** Two peers in one page, connected by a simulated network. */
export class LocalMatch {
  readonly peers: Peer[];
  readonly net: SimulatedNetwork;
  /** Records the match from your side (player 1). */
  readonly recorder: ReplayRecorder<ArenaState>;

  constructor(conditions: NetworkConditions, inputDelay: number) {
    this.net = new SimulatedNetwork(conditions, { seed: (Math.random() * 2 ** 31) | 0 });
    const game = arenaGame(config, 2);
    const seed = 0x5eed;
    const initial = createArenaState(config, 2, seed);
    this.peers = [0, 1].map((player) => {
      const session = new RollbackSession(game, initial, {
        localPlayer: player,
        inputDelay,
        maxRollback: 12,
      });
      return createPeer(session, new PeerLink(session, this.net.createTransport(player), [0, 1]));
    });
    this.recorder = new ReplayRecorder((this.peers[0] as Peer).session, {
      fingerprint,
      settings: { players: 2, seed, inputDelay },
      app: APP,
    });
  }

  tick(opponent: 'bot' | 'human', views: readonly object[]): void {
    this.peers.forEach((peer, i) => {
      const state = peer.session.state;
      tickPeer(peer, () =>
        i === 0
          ? wasdInput(state, 0, views[0] as object)
          : opponent === 'bot'
            ? botInput(state, 1)
            : arrowsInput(),
      );
    });
    this.net.pump();
    this.recorder.update();
  }

  close(): void {
    this.recorder.stop();
    for (const p of this.peers) p.link.close();
  }
}
