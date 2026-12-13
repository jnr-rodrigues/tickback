import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

const port = 4173;
/** Local PeerJS broker for the online e2e test: no external service in CI. */
export const brokerPort = 9000;
/** Local matchmaker for the find-match e2e test (built by `pnpm build`). */
export const matchmakerPort = 8787;
/** Local coturn for the relay e2e test, when installed (CI installs it for Chromium). */
const turnPort = 3479;
const turnSecret = 'e2e-only-turn-secret';
const hasTurn = existsSync('/usr/bin/turnserver');

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: `http://localhost:${port}` },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        // Expose real host candidates instead of mDNS names, so two pages on one machine connect.
        launchOptions: { args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] },
      },
    },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
  webServer: [
    {
      command: `pnpm --filter @tickback/example-arena preview --port ${port} --strictPort`,
      port,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: `pnpm exec peerjs --port ${brokerPort}`,
      port: brokerPort,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'node apps/matchmaker/dist/main.js',
      port: matchmakerPort,
      env: {
        PORT: String(matchmakerPort),
        MATCHMAKER_SECRET: 'e2e-only-secret-0123456789',
        VERIFIER_MODULE: 'examples/arena/dist-verify/verify.js',
        ...(hasTurn
          ? { TURN_URLS: `turn:127.0.0.1:${turnPort}?transport=udp`, TURN_SECRET: turnSecret }
          : {}),
      },
      reuseExistingServer: !process.env.CI,
    },
    ...(hasTurn
      ? [
          {
            // Loopback peers are allowed only because both browsers run on this machine.
            command: [
              'turnserver -n --no-cli --no-tls --no-dtls --log-file stdout',
              `--listening-ip 127.0.0.1 --relay-ip 127.0.0.1 --listening-port ${turnPort}`,
              `--use-auth-secret --static-auth-secret ${turnSecret} --realm tickback.test`,
              '--allow-loopback-peers --min-port 49160 --max-port 49200',
            ].join(' '),
            port: turnPort,
            reuseExistingServer: !process.env.CI,
          },
        ]
      : []),
  ],
});
