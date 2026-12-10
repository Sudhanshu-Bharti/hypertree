import { expect, test } from '@playwright/test';

test('make a key, sign "gm", check it here', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New key' }).click();
  await expect(page.locator('#pk')).toHaveText(/^[0-9a-f]{72}$/, { timeout: 20_000 });
  await page.locator('#text').fill('gm');
  await page.getByRole('button', { name: 'Sign', exact: true }).click();
  await expect(page.locator('#sig-size')).toContainText('5,646', { timeout: 20_000 });
  await page.getByRole('button', { name: 'Check here' }).click();
  await expect(page.locator('#local-result')).toHaveText('valid');
});

test('Review Focus 4: an unreachable RPC is reported within 10 s and the local result stands', async ({ page }) => {
  await page.route('**/ethereum-sepolia-rpc.publicnode.com/**', (route) => route.abort());
  await page.goto('/');
  await page.getByRole('button', { name: 'New key' }).click();
  await expect(page.locator('#pk')).toHaveText(/^[0-9a-f]{72}$/, { timeout: 20_000 });
  await page.getByRole('button', { name: 'Sign', exact: true }).click();
  await expect(page.locator('#sig-size')).toContainText('5,646', { timeout: 20_000 });
  await page.getByRole('button', { name: 'Check here' }).click();
  await expect(page.locator('#local-result')).toHaveText('valid');
  const started = Date.now();
  await page.getByRole('button', { name: 'Check on Sepolia' }).click();
  await expect(page.locator('tr[data-chain="11155111"] output')).toContainText('couldn’t reach', { timeout: 10_000 });
  expect(Date.now() - started).toBeLessThan(10_500);
  await expect(page.locator('#local-result')).toHaveText('valid');
});

test('the page opens on a checked signature', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#sig-size')).toContainText('5,646', { timeout: 20_000 });
  await expect(page.locator('#local-result')).toHaveText('valid', { timeout: 5_000 });
});

test('the hero action leads to the message, keeping the key', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#pk')).toHaveText(/^[0-9a-f]{72}$/, { timeout: 20_000 });
  const pk = await page.locator('#pk').textContent();
  await page.getByRole('button', { name: 'Sign your own' }).click();
  await expect(page.locator('#text')).toBeFocused();
  await expect(page.locator('#pk')).toHaveText(pk!);
});
