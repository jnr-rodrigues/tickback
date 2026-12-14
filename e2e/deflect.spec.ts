import { expect, test } from '@playwright/test';
import { SCENARIO_FRAMES, SCENARIO_GOLDEN_HASH } from '../examples/deflect/src/scenario-golden.js';

// Deflect, the second example, ships inside the demo at /deflect/.
test('deflect starts without errors and plays', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/deflect/');
  await expect(page.locator('#stats')).toContainText('frame', { timeout: 10_000 });
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(500);
  await page.keyboard.up('KeyW');
  expect(errors).toEqual([]);
});

test('a scripted deflect match ends in the golden state in this engine too', async ({ page }) => {
  await page.goto('/deflect/');
  await page.waitForFunction(() => 'deflect' in window);
  const hash = await page.evaluate(
    (f) =>
      (window as unknown as { deflect: { runScenario(f: number): number } }).deflect.runScenario(f),
    SCENARIO_FRAMES,
  );
  expect(hash).toBe(SCENARIO_GOLDEN_HASH);
});
