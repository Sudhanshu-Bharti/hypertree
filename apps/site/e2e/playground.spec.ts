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

test('signing checks the signature here right away', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#local-result')).toHaveText('valid', { timeout: 20_000 });
  await page.locator('#text').fill('hello');
  await page.getByRole('button', { name: 'Sign', exact: true }).click();
  await expect(page.locator('#map-msg')).toHaveText('hello', { timeout: 20_000 }); // the new signature has landed
  await expect(page.locator('#local-result')).toHaveText('valid', { timeout: 5_000 });
});

test('a hanging RPC is reported within 10 s', async ({ page }) => {
  await page.route('**/ethereum-sepolia-rpc.publicnode.com/**', () => undefined); // never answered
  await page.goto('/');
  await expect(page.locator('#local-result')).toHaveText('valid', { timeout: 20_000 });
  const started = Date.now();
  await page.getByRole('button', { name: 'Check on Sepolia' }).click();
  await expect(page.locator('tr[data-chain="11155111"] output')).toContainText('couldn’t reach', { timeout: 10_000 });
  expect(Date.now() - started).toBeLessThan(10_000);
});

test('an on-chain answer for an older signature is dropped', async ({ page }) => {
  await page.route('**/ethereum-sepolia-rpc.publicnode.com/**', async (route) => {
    await new Promise((r) => setTimeout(r, 1_500));
    await route.abort();
  });
  await page.goto('/');
  await expect(page.locator('#local-result')).toHaveText('valid', { timeout: 20_000 });
  await page.getByRole('button', { name: 'Check on Sepolia' }).click();
  await page.locator('#text').fill('newer');
  await page.getByRole('button', { name: 'Sign', exact: true }).click();
  await page.waitForTimeout(3_000);
  await expect(page.locator('tr[data-chain="11155111"] output')).toHaveText('not checked');
});

test('a failed WASM load is shown, frees the button, and a retry works', async ({ page, context }) => {
  await context.route('**/*.wasm', (route) => route.abort());
  await page.goto('/');
  await expect(page.locator('#pk')).toContainText('couldn’t', { timeout: 20_000 });
  const newKey = page.getByRole('button', { name: 'New key' });
  await expect(newKey).toBeEnabled();
  await context.unroute('**/*.wasm');
  await newKey.click();
  await expect(page.locator('#pk')).toHaveText(/^[0-9a-f]{72}$/, { timeout: 20_000 });
});
