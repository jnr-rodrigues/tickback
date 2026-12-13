import { expect, type Page, test } from '@playwright/test';

interface OnlineSnapshot {
  phase: string;
  frame: number;
  desync: unknown;
  checksums: [number, number][];
}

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
