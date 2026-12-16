import { existsSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';

interface OnlineSnapshot {
  phase: string;
  frame: number;
  desync: unknown;
  checksums: [number, number][];
}

const matchmakerPort = 8787;

const online = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { tickback: { online(): OnlineSnapshot | null } }).tickback.online(),
  );

// WebRTC between two pages of one headless browser is reliable in Chromium;
// the cross-engine guarantee comes from determinism.spec.ts.
test.skip(({ browserName }) => browserName !== 'chromium', 'WebRTC e2e runs in Chromium');

test('two browsers play an online match through an invite link', async ({ browser }) => {
  // Connecting, playing, then noticing the guest is gone (up to 8 s of silence) takes a while.
  test.setTimeout(60_000);
  const hostContext = await browser.newContext();
  const guestContext = await browser.newContext();
  // Different effects settings on each side must not matter: effects never touch the game.
  await hostContext.addInitScript(() => localStorage.setItem('tickback.quality', 'off'));
  await guestContext.addInitScript(() => localStorage.setItem('tickback.quality', 'full'));
  const host = await hostContext.newPage();
  const guest = await guestContext.newPage();

  await host.goto('/?broker=localhost:9000');
  await host.locator('#map').selectOption({ label: 'Harbor' });
  await host.getByRole('button', { name: /play online/i }).click();
  const invite = host.getByRole('textbox', { name: 'Invite link' });
  await expect(invite).toHaveValue(/join=tickback-/, { timeout: 15_000 });
  const link = await invite.inputValue();
  expect(link).toContain('broker=localhost');

  await guest.goto(link);
  // The guest picks another character; the choice travels as input.
  await guest.locator('#online-character').selectOption({ label: 'Anvil' });
  for (const page of [host, guest]) {
    await expect(page.locator('#online-status')).toContainText('Playing online', {
      timeout: 20_000,
    });
  }
  await expect(guest.locator('select.quality').last()).toHaveValue('full');
  await expect(host.locator('select.quality').last()).toHaveValue('off');

  // Let both run for a while, then compare the final-state checksums they share.
  await host.waitForTimeout(2500);
  const [a, b] = [await online(host), await online(guest)];
  expect(a?.desync).toBeNull();
  expect(b?.desync).toBeNull();
  expect(a?.frame).toBeGreaterThan(60);
  const guestHashes = new Map(b?.checksums);
  const shared = (a?.checksums ?? []).filter(([frame]) => guestHashes.has(frame));
  expect(shared.length).toBeGreaterThan(30);
  for (const [frame, hash] of shared) expect(guestHashes.get(frame), `frame ${frame}`).toBe(hash);

  // Closing one side ends the match on the other with a clear message.
  await guestContext.close();
  await expect(host.locator('#online-status')).toContainText(/left|lost/i, { timeout: 10_000 });
  await hostContext.close();
});

test('a link to a match that does not exist explains itself', async ({ page }) => {
  await page.goto('/?broker=localhost:9000&join=tickback-doesnotexist');
  await expect(page.locator('#online-status')).toContainText('does not exist', { timeout: 20_000 });
});

test('an invite match connects through the TURN relay the matchmaker hands out', async ({
  browser,
}) => {
  // CI installs coturn for Chromium and sets REQUIRE_TURN_E2E, so this can never be skipped there.
  test.skip(
    !existsSync('/usr/bin/turnserver') && !process.env.REQUIRE_TURN_E2E,
    'coturn is not installed',
  );
  test.setTimeout(60_000);
  const contexts = await Promise.all([0, 1].map(() => browser.newContext()));
  const [host, guest] = await Promise.all(contexts.map((c) => c.newPage()));
  if (!host || !guest) throw new Error('no pages');
  // relay=1: only relay candidates, so the match can only connect through TURN.
  // Deployed builds know their matchmaker; here both pages are told with ?mm=.
  const local = `mm=localhost:${matchmakerPort}&relay=1`;
  await host.goto(`/?broker=localhost:9000&${local}`);
  await host.getByRole('button', { name: /play online/i }).click();
  const invite = host.getByRole('textbox', { name: 'Invite link' });
  await expect(invite).toHaveValue(/join=tickback-/, { timeout: 15_000 });
  await guest.goto(`${await invite.inputValue()}&${local}`);
  for (const page of [host, guest]) {
    await expect(page.locator('#online-status')).toContainText('Playing online', {
      timeout: 30_000,
    });
  }
  await host.waitForTimeout(2000);
  const [a, b] = [await online(host), await online(guest)];
  const theirs = new Map(b?.checksums);
  const shared = (a?.checksums ?? []).filter(([frame]) => theirs.has(frame));
  expect(shared.length).toBeGreaterThan(30);
  for (const [frame, hash] of shared) expect(theirs.get(frame), `frame ${frame}`).toBe(hash);
  await Promise.all(contexts.map((c) => c.close()));
});

test('a third browser watches a live invite match from the watch link', async ({ browser }) => {
  test.setTimeout(60_000);
  const contexts = await Promise.all([0, 1, 2].map(() => browser.newContext()));
  const [host, guest, spectator] = await Promise.all(contexts.map((c) => c.newPage()));
  if (!host || !guest || !spectator) throw new Error('no pages');
  // Three pages drawing at once without a GPU starve each other on a slow runner (the third
  // page then took over 20 s to start): simulate and network only, as `render=0` is meant for.
  await host.goto('/?broker=localhost:9000&render=0');
  await host.getByRole('button', { name: /play online/i }).click();
  const invite = host.getByRole('textbox', { name: 'Invite link' });
  await expect(invite).toHaveValue(/join=tickback-/, { timeout: 15_000 });
  await guest.goto(`${await invite.inputValue()}&render=0`);
  await expect(host.locator('#online-status')).toContainText('Playing online', {
    timeout: 20_000,
  });
  // Joins a match already under way: it must catch up from frame 0.
  await host.waitForTimeout(1500);
  const watchLink = host.getByRole('textbox', { name: 'Watch link' });
  await expect(watchLink).toHaveValue(/watch=tickback-/);
  await spectator.goto(`${await watchLink.inputValue()}&render=0`);
  await expect(spectator.locator('#online-status')).toContainText('Watching live', {
    timeout: 20_000,
  });
  const watching = () =>
    spectator.evaluate(() =>
      (
        window as unknown as {
          tickback: {
            watch(): { frame: number; behind: number; verified: number; mismatch: unknown };
          };
        }
      ).tickback.watch(),
    );
  // The host's checksums come every 60 frames; wait for a few rather than a fixed time
  // (a slow runner plays fewer frames per second).
  await expect
    .poll(async () => (await watching()).verified, { timeout: 20_000 })
    .toBeGreaterThan(2);
  const watch = await watching();
  const played = await online(host);
  expect(watch.mismatch).toBeNull();
  expect(watch.verified).toBeGreaterThan(2); // the host's checksums, every 60 frames
  expect(watch.frame).toBeGreaterThan(120);
  expect(played?.frame ?? 0).toBeGreaterThanOrEqual(watch.frame);
  expect((played as unknown as { spectators: number }).spectators).toBe(1);
  // Players and spectator do not change the match: still in sync.
  expect(played?.desync).toBeNull();
  await Promise.all(contexts.map((c) => c.close()));
});
