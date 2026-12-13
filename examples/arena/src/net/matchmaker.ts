import {
  type ClientMessage,
  type PlayerInfo,
  parseServerMessage,
  SERVER_PROTOCOL_VERSION,
  type ServerMessage,
} from '@tickback/protocol';

const TOKEN_KEY = 'tickback.mm.token';

/** `localhost:8787` → `ws://localhost:8787/ws`; full ws:// or wss:// URLs are kept. */
export function matchmakerUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  if (/^wss?:\/\//.test(value)) return value;
  const m = value.match(/^([\w.-]+)(:\d{1,5})?(\/[\w/-]*)?$/);
  if (!m) return null;
  const host = m[1] as string;
  const local = host === 'localhost' || host === '127.0.0.1';
  return `${local ? 'ws' : 'wss'}://${host}${m[2] ?? ''}${m[3] ?? '/ws'}`;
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
