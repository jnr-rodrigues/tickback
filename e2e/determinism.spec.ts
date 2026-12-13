import { expect, test } from '@playwright/test';
import { runSmoke } from '@tickback/sim';
import {
  SCENARIO_FRAMES,
  SCENARIO_GOLDEN_HASH,
} from '../examples/arena/src/game/scenario-golden.js';

// What examples/arena/src/main.ts exposes on window for this check.
declare global {
  interface Window {
    tickback: {
      runSmoke(seed: number, frames: number): number;
      runScenario(frames: number): number;
    };
  }
}

// The same seed and frame count must yield the same state hash in every
// browser engine as in Node. Any drift here means peers would desync.
const CASES = [
  { seed: 1, frames: 600 },
  { seed: 0x5eed, frames: 3600 },
  { seed: -123456789, frames: 1200 },
];

let pageErrors: string[] = [];

test.beforeEach(async ({ page }) => {
  pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.goto('/');
  await page.waitForFunction(() => 'tickback' in window);
});

test('core simulation hash matches the Node reference', async ({ page }) => {
  for (const { seed, frames } of CASES) {
    const inBrowser = await page.evaluate(
      ([s, f]) => window.tickback.runSmoke(s as number, f as number),
      [seed, frames],
    );
    expect(inBrowser, `seed=${seed} frames=${frames}`).toBe(runSmoke(seed, frames));
  }
});

test('a full scripted arena match ends in the golden state', async ({ page }) => {
  // Movement, wall collision, fixed-point trig, spread RNG, hits and respawns.
  const inBrowser = await page.evaluate((f) => window.tickback.runScenario(f), SCENARIO_FRAMES);
  expect(inBrowser).toBe(SCENARIO_GOLDEN_HASH);
});

test('the playable page starts without errors', async ({ page }) => {
  await expect(page.locator('canvas')).toBeVisible();
  await page.waitForTimeout(1000); // ~60 rollback frames on both peers
  expect(pageErrors).toEqual([]);
});

test('buttons are only enabled once the page can handle them', async ({ page }) => {
  await expect(page.getByRole('button', { name: /play online/i })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Watch replay…' })).toBeEnabled();
});
