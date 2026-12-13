import {
  type NetworkConditions,
  PeerLink,
  ReplayRecorder,
  RollbackSession,
  SimulatedNetwork,
} from '@tickback/netcode';
import { APP, fingerprint } from '../build.js';
import { botInput } from '../game/bot.js';
import type { ArenaConfig } from '../game/config.js';
import { arenaFor } from '../game/content.js';
import { type ArenaState, arenaGame, createArenaState } from '../game/rules.js';
import { arrowsInput, wasdInput } from '../ui/input.js';
import { createPeer, type Peer, tickPeer } from '../ui/peer.js';

/** Two peers in one page, connected by a simulated network. */
export class LocalMatch {
  readonly peers: Peer[];
  readonly net: SimulatedNetwork;
  /** Records the match from your side (player 1). */
  readonly recorder: ReplayRecorder<ArenaState>;
  readonly config: ArenaConfig;
  readonly players: number;
  /** The peers whose screens are shown: yours, and the first player of the other team. */
  readonly shown: readonly [Peer, Peer];

  constructor(conditions: NetworkConditions, inputDelay: number, mapIndex: number, players = 2) {
    this.players = players;
    const config = arenaFor(mapIndex);
    this.config = config;
    this.net = new SimulatedNetwork(conditions, { seed: (Math.random() * 2 ** 31) | 0 });
    const game = arenaGame(config, players);
    const seed = 0x5eed;
    const initial = createArenaState(config, players, seed);
    const ids = Array.from({ length: players }, (_, p) => p);
    this.peers = ids.map((player) => {
      const session = new RollbackSession(game, initial, {
        localPlayer: player,
        inputDelay,
        maxRollback: 12,
      });
      return createPeer(session, new PeerLink(session, this.net.createTransport(player), ids));
    });
    this.shown = [this.peers[0] as Peer, this.peers[Math.ceil(players / 2)] as Peer];
    this.recorder = new ReplayRecorder((this.peers[0] as Peer).session, {
      fingerprint,
      settings: { players, seed, inputDelay, options: [mapIndex] },
      app: APP,
    });
  }

  tick(opponent: 'bot' | 'human', views: readonly object[]): void {
    this.peers.forEach((peer, i) => {
      const state = peer.session.state;
      tickPeer(peer, () =>
        i === 0
          ? wasdInput(state, 0, views[0] as object)
          : opponent === 'human' && this.players === 2
            ? arrowsInput(this.config.characters.length > 1 ? 1 : 0)
            : botInput(state, i, this.config),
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
