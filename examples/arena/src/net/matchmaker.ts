import {
  type ClientMessage,
  type IceServer,
  type PlayerInfo,
  parseServerMessage,
  SERVER_PROTOCOL_VERSION,
  type ServerMessage,
} from '@tickback/protocol';

const TOKEN_KEY = 'tickback.mm.token';

/**
 * The matchmaker to use. A link (`?mm=`) may only point at a matchmaker on
 * this computer (`localhost:8787`, for development): a shared link must not
 * be able to send players' tokens and signaling to someone else's server.
 * Deployed builds set their matchmaker at build time (`VITE_MATCHMAKER_URL`).
 */
export function matchmakerUrl(param: string | null, built: string | undefined): string | null {
  const m = param?.match(/^(?:localhost|127\.0\.0\.1):(\d{1,5})$/);
  if (m) {
    const port = Number(m[1]);
    return port > 0 && port < 65536 ? `ws://localhost:${port}/ws` : null;
  }
  return built && /^wss?:\/\//.test(built) ? built : null;
}

/** The matchmaker's `/ice` endpoint, next to its WebSocket (`wss://host/ws` → `https://host/ice`). */
export function iceUrlFor(mmUrl: string): string {
  const url = new URL(mmUrl);
  url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
  url.pathname = `${url.pathname.replace(/\/?(ws)?$/, '')}/ice`;
  url.search = '';
  return url.toString();
}

const isIceServer = (s: unknown): s is IceServer => {
  if (typeof s !== 'object' || s === null) return false;
  const { urls, username, credential } = s as Record<string, unknown>;
  const urlsOk =
    typeof urls === 'string' ||
    (Array.isArray(urls) && urls.length > 0 && urls.every((u) => typeof u === 'string'));
  return (
    urlsOk &&
    (username === undefined || typeof username === 'string') &&
    (credential === undefined || typeof credential === 'string')
  );
};

/**
 * ICE servers (with TURN credentials, when the matchmaker has a relay) for a
 * match started from an invite link. Null if the matchmaker cannot be reached
 * in time or answers anything else: the match then tries without a relay.
 */
export async function fetchInviteIce(mmUrl: string, timeoutMs = 2000): Promise<IceServer[] | null> {
  try {
    const res = await fetch(iceUrlFor(mmUrl), { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const body = (await res.json()) as { iceServers?: unknown };
    const list = body.iceServers;
    return Array.isArray(list) && list.length > 0 && list.every(isIceServer) ? list : null;
  } catch {
    return null;
  }
}

/**
 * A connection to the matchmaker. Keeps the guest token in the browser, so
 * the player keeps their rating between visits.
 */
export class MatchmakerClient {
  readonly you: PlayerInfo;
  readonly #ws: WebSocket;
  readonly #handlers = new Set<(m: ServerMessage) => void>();

  private constructor(ws: WebSocket, you: PlayerInfo) {
    this.#ws = ws;
    this.you = you;
    ws.addEventListener('message', (e) => {
      const m = typeof e.data === 'string' ? parseServerMessage(e.data) : null;
      if (m) for (const h of this.#handlers) h(m);
    });
    ws.addEventListener('close', () => {
      for (const h of this.#handlers)
        h({ t: 'error', code: 'not-ready', message: 'Lost the connection to the matchmaker.' });
    });
  }

  static connect(url: string, hello: { game: string; build: number }): Promise<MatchmakerClient> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      const fail = (message: string) => {
        reject(new Error(message));
        ws.close();
      };
      const timer = setTimeout(() => fail('The matchmaker did not answer.'), 10_000);
      ws.addEventListener('error', () => fail('Could not reach the matchmaker.'));
      ws.addEventListener('open', () => {
        const token = localStorage.getItem(TOKEN_KEY) ?? undefined;
        const message: ClientMessage = {
          t: 'hello',
          v: SERVER_PROTOCOL_VERSION,
          ...hello,
          ...(token ? { token } : {}),
        };
        ws.send(JSON.stringify(message));
      });
      const first = (e: MessageEvent) => {
        const m = typeof e.data === 'string' ? parseServerMessage(e.data) : null;
        if (!m) return;
        ws.removeEventListener('message', first);
        clearTimeout(timer);
        if (m.t !== 'welcome')
          return fail(m.t === 'error' ? m.message : 'Unexpected answer from the matchmaker.');
        localStorage.setItem(TOKEN_KEY, m.token);
        resolve(new MatchmakerClient(ws, m.you));
      };
      ws.addEventListener('message', first);
    });
  }

  /** Listens to every server message; returns a function that stops listening. */
  on(handler: (m: ServerMessage) => void): () => void {
    this.#handlers.add(handler);
    return () => this.#handlers.delete(handler);
  }

  send(message: ClientMessage): void {
    if (this.#ws.readyState === WebSocket.OPEN) this.#ws.send(JSON.stringify(message));
  }

  close(): void {
    this.#handlers.clear();
    this.#ws.close();
  }
}
