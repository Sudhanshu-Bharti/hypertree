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

test('the L2 testnets are listed and report a missing verifier plainly', async ({ page }) => {
  await page.route('**/base-sepolia-rpc.publicnode.com/**', (route) => {
    const { id } = route.request().postDataJSON();
    return route.fulfill({ json: { jsonrpc: '2.0', id, result: '0x' } });
  });
  await page.goto('/');
  await expect(page.locator('#local-result')).toHaveText('valid', { timeout: 20_000 });
  await expect(page.getByRole('button', { name: 'Check on Hoodi' })).toHaveCount(0);
  for (const name of ['Sepolia', 'Base Sepolia', 'OP Sepolia', 'Arbitrum Sepolia']) {
    await expect(page.getByRole('button', { name: `Check on ${name}`, exact: true })).toBeVisible();
  }
  await page.getByRole('button', { name: 'Check on Base Sepolia' }).click();
  await expect(page.locator('tr[data-chain="84532"] output')).toHaveText('verifier not yet deployed on this network', { timeout: 10_000 });
});

// Pinned answers for each mainnet RPC: ETH at $2,000; gas 2 gwei on Ethereum, 0.01 on Base, 0.001 on OP;
// a 1e12 wei L1 data fee on Base and OP; Arbitrum 250,000 L1 gas at a 0.01 gwei base fee.
const word = (n: bigint) => n.toString(16).padStart(64, '0');
const PRICED: Record<string, { gasPrice?: bigint; calls: Record<string, string> }> = {
  'ethereum-rpc.publicnode.com': {
    gasPrice: 2_000_000_000n,
    calls: { '0x5f4ec3df9cbd43714fe2740f5e3616155c5b8419': '0x' + word(1n) + word(200_000_000_000n) + word(0n) + word(0n) + word(1n) },
  },
  'base-rpc.publicnode.com': { gasPrice: 10_000_000n, calls: { '0x420000000000000000000000000000000000000f': '0x' + word(1_000_000_000_000n) } },
  'optimism-rpc.publicnode.com': { gasPrice: 1_000_000n, calls: { '0x420000000000000000000000000000000000000f': '0x' + word(1_000_000_000_000n) } },
  'arbitrum-one-rpc.publicnode.com': { calls: { '0x00000000000000000000000000000000000000c8': '0x' + word(250_000n) + word(10_000_000n) + word(30_000_000_000n) } },
};

test('one check is priced live on Ethereum and three rollups', async ({ page }) => {
  for (const [host, answers] of Object.entries(PRICED)) {
    await page.route(`**/${host}/**`, (route) => {
      const { id, method, params } = route.request().postDataJSON();
      const result = method === 'eth_gasPrice' ? `0x${answers.gasPrice!.toString(16)}` : answers.calls[String(params[0].to).toLowerCase()];
      return route.fulfill({ json: { jsonrpc: '2.0', id, result } });
    });
  }
  await page.goto('/');
  await expect(page.locator('#local-result')).toHaveText('valid', { timeout: 20_000 });
  await page.locator('#price').scrollIntoViewIfNeeded();
  const row = (net: string) => page.locator(`tr[data-price="${net}"]`);
  await expect(row('ethereum').locator('.usd')).toHaveText('$1.00', { timeout: 10_000 });
  await expect(row('base').locator('.usd')).toHaveText('$0.0070');
  await expect(row('base').locator('.ratio')).toHaveText('143× cheaper');
  await expect(row('optimism').locator('.usd')).toHaveText('$0.0025');
  await expect(row('optimism').locator('.ratio')).toHaveText('400× cheaper');
  await expect(row('arbitrum').locator('.usd')).toHaveText('$0.010');
  await expect(row('arbitrum').locator('.ratio')).toHaveText('100× cheaper');
  await expect(page.locator('#price-best')).toHaveText('$0.0025');
  await expect(page.locator('#price-best-unit')).toHaveText('for one check on OP Mainnet, against $1.00 on Ethereum');
});

test('a network that cannot be priced says so and the others still price', async ({ page }) => {
  for (const [host, answers] of Object.entries(PRICED)) {
    await page.route(`**/${host}/**`, (route) => {
      if (host.startsWith('base')) return route.abort();
      const { id, method, params } = route.request().postDataJSON();
      const result = method === 'eth_gasPrice' ? `0x${answers.gasPrice!.toString(16)}` : answers.calls[String(params[0].to).toLowerCase()];
      return route.fulfill({ json: { jsonrpc: '2.0', id, result } });
    });
  }
  await page.goto('/');
  await expect(page.locator('#local-result')).toHaveText('valid', { timeout: 20_000 });
  await page.locator('#price').scrollIntoViewIfNeeded();
  await expect(page.locator('tr[data-price="base"] .usd')).toHaveText('couldn’t price', { timeout: 12_000 });
  await expect(page.locator('tr[data-price="optimism"] .usd')).toHaveText('$0.0025');
  await expect(page.locator('#price-best')).toHaveText('$0.0025');
});

test('when no network can be priced the headline figure says so', async ({ page }) => {
  for (const host of Object.keys(PRICED)) await page.route(`**/${host}/**`, (route) => route.abort());
  await page.goto('/');
  await expect(page.locator('#local-result')).toHaveText('valid', { timeout: 20_000 });
  await page.locator('#price').scrollIntoViewIfNeeded();
  await expect(page.locator('#price-best-unit')).toHaveText('couldn’t reach any network to price a check', { timeout: 12_000 });
});

test('without a Pimlico key the account section says sending is off', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#account-status')).toHaveText('Sending is off: no Pimlico key');
  await expect(page.getByRole('button', { name: 'Send 10 qDEMO' })).toBeDisabled();
});
