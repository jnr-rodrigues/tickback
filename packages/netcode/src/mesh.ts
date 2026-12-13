import type { Transport } from './transport.js';

/**
 * One transport over many point-to-point links, for matches with more than
 * two players: every player has a link (say, a WebRTC data channel) to every
 * other player, and the session talks to all of them through this.
 * `links` maps each remote player to the transport that reaches it.
 * Messages for a player with no link are dropped (delivery is unreliable by
 * contract), and closing the mesh closes every link.
 */
export function meshTransport(localPeer: number, links: ReadonlyMap<number, Transport>): Transport {
  return {
    localPeer,
    send(toPeer, payload) {
      links.get(toPeer)?.send(toPeer, payload);
    },
    onMessage(handler) {
      const stops = [...links].map(([peer, link]) =>
        link.onMessage((from, payload) => {
          // A link only speaks for the player at its other end.
          if (from === peer) handler(from, payload);
        }),
      );
      return () => {
        for (const stop of stops) stop();
      };
    },
    close() {
      for (const link of links.values()) link.close();
    },
  };
}
