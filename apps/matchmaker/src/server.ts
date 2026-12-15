import { createServer, type Server } from 'node:http';
import { PROTOCOL_VERSION, SERVER_PROTOCOL_VERSION } from '@tickback/protocol';
import { DASHBOARD_HTML, DASHBOARD_JS } from './dashboard/page.js';
import { Matchmaker, type MatchmakerOptions } from './hub.js';
import { attachWebSocket, type WebSocketOptions } from './ws.js';

export interface ServerOptions {
  readonly version: string;
  /** Without a hub, only `/health` is served. */
  readonly hub?: Matchmaker | MatchmakerOptions;
  readonly ws?: WebSocketOptions;
  /** How often queues are matched. */
  readonly tickMs?: number;
  /** When set, `/metrics` and `/stats` require `Authorization: Bearer <token>`. */
  readonly metricsToken?: string;
  /** Serve the live dashboard at `/dashboard` (default true). */
  readonly dashboard?: boolean;
  /**
   * Requests per second to `/ice` (ICE servers for invite matches), shared by
   * every caller; bursts of up to 4 s worth are allowed. Default 5. The TURN
   * server's own quotas bound what the credentials can do.
   */
  readonly iceRatePerSecond?: number;
}

/** Readiness: false while starting or draining, so load balancers stop sending players. */
export interface ReadyFlag {
  ready: boolean;
}

export function createMatchmakerServer(
  {
    version,
    hub,
    ws,
    tickMs = 250,
    metricsToken,
    dashboard = true,
    iceRatePerSecond = 5,
  }: ServerOptions,
  readiness: ReadyFlag = { ready: true },
): Server {
  const matchmaker = hub instanceof Matchmaker ? hub : hub ? new Matchmaker(hub) : null;
  const json = (res: import('node:http').ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  const authorized = (req: import('node:http').IncomingMessage) =>
    !metricsToken || req.headers.authorization === `Bearer ${metricsToken}`;
  const iceBurst = iceRatePerSecond * 4;
  let iceTokens = iceBurst;
  let iceRefilled = Date.now();
  const takeIceToken = () => {
    const now = Date.now();
    iceTokens = Math.min(iceBurst, iceTokens + ((now - iceRefilled) / 1000) * iceRatePerSecond);
    iceRefilled = now;
    if (iceTokens < 1) return false;
    iceTokens--;
    return true;
  };
  const server = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0];
    if (req.method === 'GET' && path === '/ready') {
      json(res, readiness.ready ? 200 : 503, { ready: readiness.ready });
      return;
    }
    if (
      matchmaker &&
      dashboard &&
      req.method === 'GET' &&
      (path === '/dashboard' || path === '/dashboard.js')
    ) {
      const page = path === '/dashboard';
      res.writeHead(200, {
        'content-type': page ? 'text/html; charset=utf-8' : 'text/javascript; charset=utf-8',
        // The page only talks to this server; the token stays in the URL fragment, never in logs.
        'content-security-policy':
          "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; img-src 'self'",
        'referrer-policy': 'no-referrer',
        'x-content-type-options': 'nosniff',
        'cache-control': 'no-store',
      });
      res.end(page ? DASHBOARD_HTML : DASHBOARD_JS);
      return;
    }
    if (matchmaker && req.method === 'GET' && path === '/ice') {
      // Read by the game's page, served from another origin; no cookies involved.
      // The pages allowed to use the WebSocket are the only ones allowed here.
      const origins = ws?.origins ?? [];
      const origin = req.headers.origin ?? '';
      if (origins.length > 0) {
        res.setHeader('vary', 'origin');
        if (!origins.includes(origin)) {
          json(res, 403, { error: 'origin_not_allowed' });
          return;
        }
      }
      res.setHeader('access-control-allow-origin', origins.length > 0 ? origin : '*');
      if (!takeIceToken()) {
        json(res, 429, { error: 'rate_limited' });
        return;
      }
      json(res, 200, { iceServers: matchmaker.inviteIceServers() });
      return;
    }
    if (matchmaker && req.method === 'GET' && (path === '/metrics' || path === '/stats')) {
      if (!authorized(req)) {
        json(res, 401, { error: 'unauthorized' });
        return;
      }
      if (path === '/metrics') {
        res.writeHead(200, {
          'content-type': 'text/plain; version=0.0.4',
          'cache-control': 'no-store',
        });
        res.end(matchmaker.telemetry.registry.render());
      } else {
        json(res, 200, { version, ...matchmaker.live(), recent: matchmaker.telemetry.recent });
      }
      return;
    }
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
