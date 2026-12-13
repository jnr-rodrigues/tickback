import { expect, test } from '@playwright/test';
import { runSmoke } from '@tickback/sim';

// The same seed and frame count must yield the same state hash in every
// browser engine as in Node. Any drift here means peers would desync.
const CASES = [
  { seed: 1, frames: 600 },
  { seed: 0x5eed, frames: 3600 },
  { seed: -123456789, frames: 1200 },
];

test('simulation state hash matches the Node reference', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => 'tickback' in window);
  for (const { seed, frames } of CASES) {
    const inBrowser = await page.evaluate(
      ([s, f]) => window.tickback.runSmoke(s as number, f as number),
      [seed, frames],
    );
    expect(inBrowser, `seed=${seed} frames=${frames}`).toBe(runSmoke(seed, frames));
  }
});
