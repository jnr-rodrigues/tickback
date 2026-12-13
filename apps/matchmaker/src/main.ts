import { randomBytes } from 'node:crypto';
import { createMatchmakerServer } from './server.js';
import { FileStore, MemoryStore } from './store.js';

const port = Number(process.env.PORT ?? 8080);
const version = process.env.APP_VERSION ?? 'dev';
let secret = process.env.MATCHMAKER_SECRET ?? '';
if (!secret) {
  secret = randomBytes(24).toString('base64url');
  console.warn('MATCHMAKER_SECRET is not set: guest tokens will not survive a restart.');
}
const store = process.env.DATA_FILE ? new FileStore(process.env.DATA_FILE) : new MemoryStore();
const origins = (process.env.ALLOWED_ORIGINS ?? '').split(',').filter(Boolean);

const server = createMatchmakerServer({ version, hub: { secret, store }, ws: { origins } });
server.listen(port, () => {
  console.log(`tickback matchmaker ${version} listening on :${port} (WebSocket on /ws)`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close(() => {
      const done = store instanceof FileStore ? store.flush() : Promise.resolve();
      void done.finally(() => process.exit(0));
    });
    server.closeAllConnections();
  });
}
