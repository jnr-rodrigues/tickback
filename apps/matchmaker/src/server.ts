import { createServer, type Server } from 'node:http';
import { PROTOCOL_VERSION, SERVER_PROTOCOL_VERSION } from '@tickback/protocol';
import { Matchmaker, type MatchmakerOptions } from './hub.js';
import { attachWebSocket, type WebSocketOptions } from './ws.js';

export interface ServerOptions {
  readonly version: string;
  /** Without a hub, only `/health` is served. */
  readonly hub?: Matchmaker | MatchmakerOptions;
  readonly ws?: WebSocketOptions;
  /** How often queues are matched. */
  readonly tickMs?: number;
}

export function createMatchmakerServer({ version, hub, ws, tickMs = 250 }: ServerOptions): Server {
  const matchmaker = hub instanceof Matchmaker ? hub : hub ? new Matchmaker(hub) : null;
  const server = createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          status: 'ok',
          version,
          protocol: PROTOCOL_VERSION,
          serverProtocol: SERVER_PROTOCOL_VERSION,
          ...(matchmaker ? matchmaker.stats() : {}),
        }),
      );
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'not_found' }));
  });
  if (matchmaker) {
    const wss = attachWebSocket(server, matchmaker, ws);
    const timer = setInterval(() => matchmaker.tick(), tickMs);
    // Closing the server also drops the WebSocket clients, or it would wait for them forever.
    const close = server.close.bind(server);
    server.close = (callback?: (error?: Error) => void) => {
      clearInterval(timer);
      for (const socket of wss.clients) socket.terminate();
      wss.close();
      return close(callback);
    };
  }
  return server;
}
