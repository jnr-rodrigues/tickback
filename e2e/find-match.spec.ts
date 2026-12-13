import { existsSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';

interface OnlineSnapshot {
  phase: string;
  frame: number;
  desync: unknown;
  checksums: [number, number][];
  scoreToWin: number;
}

const online = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { tickback: { online(): OnlineSnapshot | null } }).tickback.online(),
  );

/** Same port as the matchmaker web server in playwright.config.ts. */
const matchmakerPort = 8787;

test.skip(({ browserName }) => browserName !== 'chromium', 'WebRTC e2e runs in Chromium');
// One shared matchmaker: tests in parallel would match each other's players.
test.describe.configure({ mode: 'serial' });

test('two players find each other through the matchmaker and play in sync', async ({ browser }) => {
  const contexts = await Promise.all([0, 1].map(() => browser.newContext()));
  const pages = await Promise.all(contexts.map((c) => c.newPage()));
  for (const page of pages) {
    await page.goto(`/?mm=localhost:${matchmakerPort}`);
    await page.getByRole('button', { name: /find match/i }).click();
  }
  for (const page of pages) {
    await expect(page.locator('#online-status')).toContainText('Playing online', {
      timeout: 25_000,
    });
  }

  await pages[0]?.waitForTimeout(2500);
  const [a, b] = await Promise.all(pages.map(online));
  expect(a?.desync).toBeNull();
  expect(b?.desync).toBeNull();
  // Matchmaker matches are ranked: they end at the kill target the server verifies.
  expect(a?.scoreToWin).toBe(5);
  expect(b?.scoreToWin).toBe(5);
  const theirs = new Map(b?.checksums);
  const shared = (a?.checksums ?? []).filter(([frame]) => theirs.has(frame));
  expect(shared.length).toBeGreaterThan(30);
  for (const [frame, hash] of shared) expect(theirs.get(frame), `frame ${frame}`).toBe(hash);

  // The matchmaker remembers the player: the guest token is kept in the browser.
  const token = await pages[0]?.evaluate(() => localStorage.getItem('tickback.mm.token'));
  expect(token).toMatch(/^p_/);

  // Two pages rendering a match would starve the next tests of CPU on small CI machines.
  await Promise.all(contexts.map((c) => c.close()));
});

test('players connect through the TURN relay the matchmaker hands out', async ({ browser }) => {
  // CI installs coturn for Chromium and sets REQUIRE_TURN_E2E, so this can never be skipped there.
  test.skip(
    !existsSync('/usr/bin/turnserver') && !process.env.REQUIRE_TURN_E2E,
    'coturn is not installed',
  );
  test.setTimeout(60_000);
  const contexts = await Promise.all([0, 1].map(() => browser.newContext()));
  const pages = await Promise.all(contexts.map((c) => c.newPage()));
  // relay=1: only relay candidates, so the match can only connect through TURN,
  // exactly what players behind symmetric NATs need.
  for (const page of pages) {
    await page.goto(`/?mm=localhost:${matchmakerPort}&relay=1`);
    await page.getByRole('button', { name: /find match/i }).click();
  }
  for (const page of pages) {
    await expect(page.locator('#online-status')).toContainText('Playing online', {
      timeout: 30_000,
    });
  }
  await pages[0]?.waitForTimeout(2000);
  const [a, b] = await Promise.all(pages.map(online));
  const theirs = new Map(b?.checksums);
  const shared = (a?.checksums ?? []).filter(([frame]) => theirs.has(frame));
  expect(shared.length).toBeGreaterThan(30);
  for (const [frame, hash] of shared) expect(theirs.get(frame), `frame ${frame}`).toBe(hash);
  await Promise.all(contexts.map((c) => c.close()));
});

test('a player who leaves loses by forfeit, verified on the server', async ({ browser }) => {
  test.setTimeout(90_000);
  const contexts = await Promise.all([0, 1].map(() => browser.newContext()));
  const pages = await Promise.all(contexts.map((c) => c.newPage()));
  for (const page of pages) {
    await page.goto(`/?mm=localhost:${matchmakerPort}`);
    await page.getByRole('button', { name: /find match/i }).click();
  }
  for (const page of pages) {
    await expect(page.locator('#online-status')).toContainText('Playing online', {
      timeout: 25_000,
    });
  }
  await pages[0]?.waitForTimeout(1500);
  await contexts[1]?.close();
  // The one who stayed sends their replay; the server re-simulates it with the arena's verifier.
  await expect(pages[0]?.locator('#online-status') ?? null).toContainText('win by forfeit', {
    timeout: 40_000,
  });
  await expect(pages[0]?.locator('#online-status') ?? null).toContainText(
    /Rating 1\d{3} \(\+\d+\)/,
  );
  await contexts[0]?.close();
});

test('four players find a 2v2 match and play it in sync over a mesh', async ({ browser }) => {
  test.setTimeout(90_000);
  const contexts = await Promise.all([0, 1, 2, 3].map(() => browser.newContext()));
  const pages = await Promise.all(contexts.map((c) => c.newPage()));
  // render=0: four pages drawing with software WebGL starve a 2-core CI machine (reproduced
  // locally with taskset); this test is about the network and the simulation, not pixels.
  for (const page of pages) {
    await page.goto(`/?mm=localhost:${matchmakerPort}&render=0`);
    await page.locator('#mm-mode').selectOption('2v2');
    await page.getByRole('button', { name: /find match/i }).click();
  }
  for (const page of pages) {
    await expect(page.locator('#online-status')).toContainText('Playing online', {
      timeout: 40_000,
    });
  }
  // Wait for real play on every page (slow CI machines run four pages at once).
  await expect
    .poll(
      async () => Math.min(...(await Promise.all(pages.map(online))).map((s) => s?.frame ?? 0)),
      {
        timeout: 40_000,
      },
    )
    .toBeGreaterThan(240);
  const snaps = await Promise.all(pages.map(online));
  const [first, ...rest] = snaps;
  for (const s of snaps) expect(s?.desync).toBeNull();
  // Every pair of players agrees on every frame they both confirmed.
  for (const other of rest) {
    const theirs = new Map(other?.checksums);
    const shared = (first?.checksums ?? []).filter(([frame]) => theirs.has(frame));
    expect(shared.length).toBeGreaterThan(20);
    for (const [frame, hash] of shared) expect(theirs.get(frame), `frame ${frame}`).toBe(hash);
  }
  await Promise.all(contexts.map((c) => c.close()));
});

test('the search can be cancelled', async ({ page }) => {
  await page.goto(`/?mm=localhost:${matchmakerPort}`);
  await page.getByRole('button', { name: /find match/i }).click();
  await expect(page.locator('#online-status')).toContainText('Searching', { timeout: 10_000 });
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('#controls')).toBeVisible();
});

test('without a matchmaker there is no Find match button', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: /play online/i })).toBeEnabled();
  await expect(page.getByRole('button', { name: /find match/i })).toBeHidden();
});
