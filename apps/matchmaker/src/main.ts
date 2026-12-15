import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { iceConfigFromEnv } from './ice.js';
import { createMatchmakerServer } from './server.js';
import { FileStore, MemoryStore } from './store.js';
import { jsonLogger } from './telemetry.js';
import { loadVerifier } from './verify.js';

const port = Number(process.env.PORT ?? 8080);
const version = process.env.APP_VERSION ?? 'dev';
let secret = process.env.MATCHMAKER_SECRET ?? '';
if (!secret) {
  secret = randomBytes(24).toString('base64url');
  jsonLogger('warn', 'config', {
    message: 'MATCHMAKER_SECRET is not set: guest tokens will not survive a restart.',
  });
}
const store = process.env.DATA_FILE ? new FileStore(process.env.DATA_FILE) : new MemoryStore();
const origins = (process.env.ALLOWED_ORIGINS ?? '').split(',').filter(Boolean);

// Without a verifier, matches still work but ratings never change (they only move on verified results).
const verifierPath = process.env.VERIFIER_MODULE;
const verifier = verifierPath ? await loadVerifier(pathToFileURL(verifierPath).href) : undefined;
if (!verifier) {
  jsonLogger('warn', 'config', {
    message: 'VERIFIER_MODULE is not set: results are not verified and ratings stay put.',
  });
}

const readiness = { ready: true };
const metricsToken = process.env.METRICS_TOKEN || undefined;
const server = createMatchmakerServer(
  {
    version,
    hub: {
      secret,
      store,
      log: jsonLogger,
      ice: iceConfigFromEnv(process.env),
      ...(verifier ? { verifier } : {}),
      // READY_CHECK_MS: players accept a found match within this many ms (unset: no check).
      ...(Number(process.env.READY_CHECK_MS) > 0
        ? { readyCheckMs: Number(process.env.READY_CHECK_MS) }
        : {}),
    },
    ws: { origins },
    ...(metricsToken ? { metricsToken } : {}),
    dashboard: process.env.DASHBOARD !== 'off',
    // ICE_RATE_PER_SECOND: how fast /ice hands out relay credentials to invite matches.
    ...(Number(process.env.ICE_RATE_PER_SECOND) > 0
      ? { iceRatePerSecond: Number(process.env.ICE_RATE_PER_SECOND) }
      : {}),
  },
  readiness,
);
server.listen(port, () => {
  jsonLogger('info', 'listening', {
    version,
    port,
    verifier: Boolean(verifier),
    persisted: Boolean(process.env.DATA_FILE),
  });
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    readiness.ready = false;
    jsonLogger('info', 'shutting-down', { signal });
    server.close(() => {
      const done = store instanceof FileStore ? store.flush() : Promise.resolve();
      void done.finally(() => process.exit(0));
    });
    server.closeAllConnections();
  });
}
