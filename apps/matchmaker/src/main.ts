import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createMatchmakerServer } from './server.js';
import { FileStore, MemoryStore } from './store.js';
import { loadVerifier } from './verify.js';

const port = Number(process.env.PORT ?? 8080);
const version = process.env.APP_VERSION ?? 'dev';
let secret = process.env.MATCHMAKER_SECRET ?? '';
if (!secret) {
  secret = randomBytes(24).toString('base64url');
  console.warn('MATCHMAKER_SECRET is not set: guest tokens will not survive a restart.');
}
const store = process.env.DATA_FILE ? new FileStore(process.env.DATA_FILE) : new MemoryStore();
const origins = (process.env.ALLOWED_ORIGINS ?? '').split(',').filter(Boolean);

// Without a verifier, matches still work but ratings never change (they only move on verified results).
const verifierPath = process.env.VERIFIER_MODULE;
const verifier = verifierPath ? await loadVerifier(pathToFileURL(verifierPath).href) : undefined;
if (!verifier)
  console.warn('VERIFIER_MODULE is not set: results are not verified and ratings stay put.');

const server = createMatchmakerServer({
  version,
  hub: { secret, store, ...(verifier ? { verifier } : {}) },
  ws: { origins },
});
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
