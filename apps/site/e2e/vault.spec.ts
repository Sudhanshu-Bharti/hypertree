// Keeping the key on this device: the seed encrypted with a passkey's PRF output, through a virtual authenticator.
import { expect, test, type Page } from '@playwright/test';

async function authenticator(page: Page, hasPrf = true) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, hasPrf },
  });
}
async function ready(page: Page) {
  await page.route('**/*publicnode.com/**', (r) => r.abort());
  await page.goto('/');
  await expect(page.locator('#pk')).toHaveText(/^[0-9a-f]{72}$/, { timeout: 20_000 });
}
const vaultStatus = (page: Page) => page.locator('#vault-status');
async function save(page: Page) {
  await page.locator('details.seed summary').click();
  await page.getByRole('button', { name: 'Keep on this device' }).click();
  await expect(vaultStatus(page)).toHaveText(/^kept on this device/, { timeout: 20_000 });
}

test('a saved key comes back after a reload, and storage never holds the seed', async ({ page }) => {
  await authenticator(page);
  await ready(page);
  const pk = await page.locator('#pk').textContent();
  await save(page);
  await page.getByRole('button', { name: 'Reveal seed' }).click();
  await expect(page.locator('#seed')).toHaveText(/^[0-9a-f]{64}$/);
  const seed = (await page.locator('#seed').textContent())!;
  const stored = await page.evaluate(() => localStorage.getItem('quantum-sign:vault'));
  expect(stored).toContain(pk!);
  expect(stored).not.toContain(seed);
  await page.reload();
  await expect(page.locator('#pk')).toHaveText(/^[0-9a-f]{72}$/, { timeout: 20_000 });
  expect(await page.locator('#pk').textContent()).not.toBe(pk); // a fresh key until unlocked
  await page.getByRole('button', { name: 'Unlock saved key' }).click();
  await expect(page.locator('#pk')).toHaveText(pk!, { timeout: 20_000 });
});

test('a tampered record does not unlock, and the current key stays', async ({ page }) => {
  await authenticator(page);
  await ready(page);
  await save(page);
  await page.evaluate(() => {
    const r = JSON.parse(localStorage.getItem('quantum-sign:vault')!);
    r.ciphertext = (r.ciphertext[0] === 'a' ? 'b' : 'a') + r.ciphertext.slice(1);
    localStorage.setItem('quantum-sign:vault', JSON.stringify(r));
  });
  const saved = (await page.locator('#pk').textContent())!;
  await page.getByRole('button', { name: 'New key' }).click();
  await expect(page.locator('#pk')).not.toHaveText(saved, { timeout: 20_000 });
  await expect(page.locator('#pk')).toHaveText(/^[0-9a-f]{72}$/, { timeout: 20_000 });
  const current = await page.locator('#pk').textContent();
  await page.getByRole('button', { name: 'Unlock saved key' }).click();
  await expect(page.locator('#unlock-status')).toHaveText('couldn’t unlock the saved key', { timeout: 20_000 });
  expect(await page.locator('#pk').textContent()).toBe(current);
});

test('Forget removes the saved key', async ({ page }) => {
  await authenticator(page);
  await ready(page);
  await save(page);
  await page.getByRole('button', { name: 'Forget saved key' }).click();
  await expect(vaultStatus(page)).toHaveText('not kept on this device');
  expect(await page.evaluate(() => localStorage.getItem('quantum-sign:vault'))).toBeNull();
  await expect(page.getByRole('button', { name: 'Unlock saved key' })).toBeHidden();
});

test('a passkey without PRF saves nothing and says so', async ({ page }) => {
  await authenticator(page, false);
  await ready(page);
  await page.locator('details.seed summary').click();
  await page.getByRole('button', { name: 'Keep on this device' }).click();
  await expect(vaultStatus(page)).toHaveText('this passkey can’t encrypt a key; nothing was saved', { timeout: 20_000 });
  expect(await page.evaluate(() => localStorage.getItem('quantum-sign:vault'))).toBeNull();
});

test('signing with the saved key counts, on this device', async ({ page }) => {
  await authenticator(page);
  await ready(page);
  await save(page);
  await page.getByRole('button', { name: 'Sign', exact: true }).click();
  await page.getByRole('button', { name: 'Sign', exact: true }).click();
  await expect(vaultStatus(page)).toHaveText(/^kept on this device, 2 signatures$/);
});

test('while a key is kept, Keep is off: a new key can’t overwrite it, nor a second Keep reset its count', async ({ page }) => {
  await authenticator(page);
  await ready(page);
  await save(page);
  const keep = page.getByRole('button', { name: 'Keep on this device' });
  await expect(keep).toBeHidden();
  const saved = (await page.locator('#pk').textContent())!;
  await page.getByRole('button', { name: 'New key' }).click();
  await expect(page.locator('#pk')).not.toHaveText(saved, { timeout: 20_000 });
  await expect(page.locator('#pk')).toHaveText(/^[0-9a-f]{72}$/, { timeout: 20_000 });
  await expect(vaultStatus(page)).toHaveText('another key is kept on this device');
  await expect(keep).toBeHidden();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('quantum-sign:vault')!).publicKey)).toBe(saved);
});
