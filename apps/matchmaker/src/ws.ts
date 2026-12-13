import type { IncomingMessage, Server } from 'node:http';
import { MAX_SERVER_MESSAGE, parseClientMessage, type ServerMessage } from '@tickback/protocol';
import { WebSocket, WebSocketServer } from 'ws';
import type { Matchmaker } from './hub.js';

export interface WebSocketOptions {
  readonly path?: string;
  /** Messages per second allowed per connection, and the burst on top. */
  readonly ratePerSecond?: number;
  readonly burst?: number;
  /** Allowed `Origin` headers; empty = any. */
  readonly origins?: readonly string[];
  /** Ping interval; a client that misses a pong is dropped. */
  readonly heartbeatMs?: number;
}

/** Bad or over-limit messages tolerated before the connection is closed. */
const STRIKES = 20;

/** Serves the matchmaker protocol over WebSocket on an existing HTTP server. */
export function attachWebSocket(
  server: Server,
  hub: Matchmaker,
  options: WebSocketOptions = {},
): WebSocketServer {
  const rate = options.ratePerSecond ?? 20;
  const burst = options.burst ?? 40;
  const origins = options.origins ?? [];
  const wss = new WebSocketServer({
    server,
    path: options.path ?? '/ws',
    maxPayload: MAX_SERVER_MESSAGE,
    verifyClient: ({ req }: { req: IncomingMessage }) =>
      origins.length === 0 || origins.includes(req.headers.origin ?? ''),
  });
  const alive = new WeakMap<WebSocket, boolean>();

  wss.on('connection', (socket) => {
    alive.set(socket, true);
    socket.on('pong', () => alive.set(socket, true));
    const send = (m: ServerMessage) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(m));
    };
    const connection = hub.connect({ send, close: (code, reason) => socket.close(code, reason) });

    let tokens = burst;
    let last = Date.now();
    let strikes = 0;
    const strike = () => {
      if (++strikes >= STRIKES) {
        hub.telemetry.log('warn', 'connection-dropped', { reason: 'too many bad messages' });
        socket.close(1008, 'too many bad messages');
      }
    };

    socket.on('message', (data, isBinary) => {
      const now = Date.now();
      tokens = Math.min(burst, tokens + ((now - last) / 1000) * rate);
      last = now;
      if (tokens < 1) {
        hub.telemetry.error('rate-limited');
        send({ t: 'error', code: 'rate-limited', message: 'slow down' });
        return strike();
      }
      tokens--;
      const message = isBinary ? null : parseClientMessage(data.toString());
      if (!message) {
        hub.telemetry.error('bad-message');
        send({ t: 'error', code: 'bad-message', message: 'not a valid message' });
        return strike();
      }
      connection.receive(message);
    });
    socket.on('close', () => connection.closed());
    socket.on('error', () => socket.terminate());
  });

  const heartbeat = setInterval(() => {
    for (const socket of wss.clients) {
      if (!alive.get(socket)) {
        socket.terminate();
        continue;
      }
      alive.set(socket, false);
      socket.ping();
    }
  }, options.heartbeatMs ?? 30_000);
  wss.on('close', () => clearInterval(heartbeat));
  return wss;
}
