import { expect, test } from '@playwright/test';

test('a recorded match downloads and replays to the same checksums', async ({ page }) => {
  await page.goto('/');
  await page.waitForTimeout(2500); // the local demo plays (bot vs idle player)
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download replay' }).first().click();
  const file = await (await download).path();
  expect(file).toBeTruthy();

  await page.setInputFiles('#replay-file', file);
  const status = page.locator('#replay-status');
  await expect(status).toContainText(/Frame \d+/);
  await page.selectOption('#replay-speed', '8');
  await expect(status).toContainText('Replay finished', { timeout: 20_000 });
  await expect(status).toContainText(/(\d+)\/\1 checksums match/);
});

test('an invalid file is refused with a clear message', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('canvas')).toBeVisible();
  await page.setInputFiles('#replay-file', {
    name: 'not-a-replay.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"hello":"world"}'),
  });
  await expect(page.locator('#replay-status')).toContainText('Not a valid replay');
});
