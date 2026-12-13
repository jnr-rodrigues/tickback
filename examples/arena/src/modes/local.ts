import {
  type NetworkConditions,
  PeerLink,
  RollbackSession,
  SimulatedNetwork,
} from '@tickback/netcode';
import { botInput } from '../game/bot.js';
import { trainingYard as config } from '../game/content.js';
import { arenaGame, createArenaState } from '../game/rules.js';
import { arrowsInput, wasdInput } from '../ui/input.js';
import { createPeer, type Peer, tickPeer } from '../ui/peer.js';

/** Two peers in one page, connected by a simulated network. */
export class LocalMatch {
  readonly peers: Peer[];
  readonly net: SimulatedNetwork;

  constructor(conditions: NetworkConditions, inputDelay: number) {
    this.net = new SimulatedNetwork(conditions, { seed: (Math.random() * 2 ** 31) | 0 });
    const game = arenaGame(config, 2);
    const initial = createArenaState(config, 2, 0x5eed);
    this.peers = [0, 1].map((player) => {
      const session = new RollbackSession(game, initial, {
        localPlayer: player,
        inputDelay,
        maxRollback: 12,
      });
      return createPeer(session, new PeerLink(session, this.net.createTransport(player), [0, 1]));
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
  }

  close(): void {
    for (const p of this.peers) p.link.close();
  }
}
