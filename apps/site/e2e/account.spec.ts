// The post-quantum account section, with Pimlico (bundler + paymaster), Base Sepolia and the price sources mocked.
import { expect, test, type Page, type Route } from '@playwright/test';
import { ACCOUNT_V2, ACCOUNT_V2_GAS, actorId, generateKey, v2Message, verify } from '@quantum-sign/core';
import { encodeErrorResult, hexToBytes, parseAbi } from 'viem';
import { formatUserOperation, getUserOperationHash } from 'viem/account-abstraction';

const ACCOUNT = '0x1111111111111111111111111111111111111111';
const PAYMASTER = '0x2222222222222222222222222222222222222222';
const OP_HASH = '0x' + 'ab'.repeat(32);
const TX_HASH = '0x' + 'cd'.repeat(32);
const word = (n: bigint | string) => (typeof n === 'string' ? n.slice(2).toLowerCase().padStart(64, '0') : n.toString(16).padStart(64, '0'));
const hex = (n: bigint) => `0x${n.toString(16)}`;

type Opts = { deployed?: boolean; bundler?: (method: string, params: unknown[]) => { result?: unknown; error?: { code: number; message: string } } | 'abort' | undefined; sendDelayMs?: number; pimlicoStatus?: number; rpcDown?: () => boolean; receipt?: Record<string, unknown> };

async function mock(page: Page, opts: Opts = {}) {
  const sent: Record<string, unknown>[] = [];
  const calls: { method: string; params: unknown[] }[] = [];
  const reply = (route: Route, id: number, body: object) => route.fulfill({ json: { jsonrpc: '2.0', id, ...body } });

  await page.route('**/api.pimlico.io/**', async (route) => {
    const { id, method, params } = route.request().postDataJSON();
    calls.push({ method, params });
    if (opts.pimlicoStatus) return route.fulfill({ status: opts.pimlicoStatus, body: 'Unauthorized' });
    const custom = opts.bundler?.(method, params);
    if (custom === 'abort') return route.abort();
    if (custom) return reply(route, id, custom);
    const gas = { preVerificationGas: hex(200_000n), verificationGasLimit: hex(1_500_000n), callGasLimit: hex(200_000n), paymasterVerificationGasLimit: hex(50_000n), paymasterPostOpGasLimit: hex(0n) };
    const price = { maxFeePerGas: hex(1_000_000n), maxPriorityFeePerGas: hex(1_000_000n) };
    const result =
      method === 'eth_chainId' ? '0x14a34'
      : method === 'pm_getPaymasterStubData' ? { paymaster: PAYMASTER, paymasterData: '0x', paymasterVerificationGasLimit: hex(50_000n), paymasterPostOpGasLimit: hex(0n) }
      : method === 'pm_getPaymasterData' ? { paymaster: PAYMASTER, paymasterData: '0x1234', paymasterVerificationGasLimit: hex(50_000n), paymasterPostOpGasLimit: hex(0n) }
      : method === 'pimlico_getUserOperationGasPrice' ? { slow: price, standard: price, fast: price }
      : method === 'eth_estimateUserOperationGas' ? gas
      : method === 'eth_sendUserOperation' ? (sent.push(params[0] as Record<string, unknown>), OP_HASH)
      : method === 'eth_getUserOperationReceipt' ? {
          userOpHash: OP_HASH, entryPoint: '0x0000000071727De22E5E9d8BAf0edAc6f37da032', sender: ACCOUNT, nonce: '0x0', paymaster: PAYMASTER,
          actualGasCost: hex(400_000_000_000n), actualGasUsed: hex(400_000n), success: true, reason: '0x', logs: [],
          ...opts.receipt,
          receipt: { transactionHash: TX_HASH, transactionIndex: '0x0', blockHash: '0x' + 'ef'.repeat(32), blockNumber: '0x1234', from: '0x' + '33'.repeat(20), to: '0x0000000071727De22E5E9d8BAf0edAc6f37da032', cumulativeGasUsed: hex(412_345n), gasUsed: hex(412_345n), effectiveGasPrice: hex(1_000_000n), contractAddress: null, logs: [], logsBloom: '0x' + '00'.repeat(256), status: '0x1', type: '0x2' },
        }
      : null;
    if (method === 'eth_sendUserOperation' && opts.sendDelayMs) await new Promise((r) => setTimeout(r, opts.sendDelayMs));
    return reply(route, id, { result });
  });

  await page.route('**/base-sepolia-rpc.publicnode.com/**', async (route) => {
    const { id, method, params } = route.request().postDataJSON();
    calls.push({ method: `base-sepolia:${method}`, params });
    if (opts.rpcDown?.()) return route.abort();
    const to = String(params?.[0]?.to ?? '').toLowerCase();
    const result =
      method === 'eth_chainId' ? '0x14a34'
      : method === 'eth_getCode' ? (opts.deployed ? '0x6080' : '0x')
      : method === 'eth_call' && to === '0x0000000071727de22e5e9d8baf0edac6f37da032' ? '0x' + word(0n) // getNonce
      : method === 'eth_call' ? '0x' + word(ACCOUNT) // factory.getAddress
      : method === 'eth_getTransactionByHash' ? { hash: TX_HASH, input: '0x' + '11'.repeat(6000), blockHash: null, blockNumber: null, from: '0x' + '33'.repeat(20), gas: '0x1', gasPrice: '0x1', nonce: '0x0', to: null, value: '0x0', transactionIndex: null, type: '0x0', v: '0x1b', r: '0x1', s: '0x1', chainId: '0x14a34' }
      : null;
    return reply(route, id, { result });
  });

  // Base mainnet price for the cost line: 0.01 gwei, a 1e12-wei L1 fee, ETH at $2,000.
  await page.route('**/base-rpc.publicnode.com/**', (route) => {
    const { id, method } = route.request().postDataJSON();
    return reply(route, id, { result: method === 'eth_gasPrice' ? hex(10_000_000n) : '0x' + word(1_000_000_000_000n) });
  });
  await page.route('**/ethereum-rpc.publicnode.com/**', (route) => {
    const { id, method } = route.request().postDataJSON();
    return reply(route, id, { result: method === 'eth_gasPrice' ? hex(2_000_000_000n) : '0x' + word(1n) + word(200_000_000_000n) + word(0n) + word(0n) + word(1n) });
  });
  await page.route('**/{optimism,arbitrum-one}-rpc.publicnode.com/**', (route) => route.abort());
  return { sent, calls };
}

async function ready(page: Page) {
  await page.goto('/');
  await expect(page.locator('#local-result')).toHaveText('valid', { timeout: 20_000 });
}
const send = (page: Page) => page.getByRole('button', { name: 'Send 10 qDEMO' });

test('the account address comes from the factory for this page’s key', async ({ page }) => {
  const { calls } = await mock(page);
  await ready(page);
  await expect(page.locator('#account-address')).toHaveText(ACCOUNT);
  const pk = (await page.locator('#pk').textContent())!;
  const id = actorId(hexToBytes(`0x${pk}`)).slice(2);
  const lookup = calls.find((c) => c.method === 'base-sepolia:eth_call' && String((c.params[0] as { data: string }).data).includes(id));
  expect(lookup).toBeTruthy();
});

test('Send signs, sends a sponsored operation that deploys the account, and shows the result', async ({ page }) => {
  const { sent, calls } = await mock(page);
  await ready(page);
  await send(page).click();
  await expect(page.locator('#account-status')).toHaveText('included in block 4,660', { timeout: 30_000 });
  await expect(page.locator('#account-tx')).toHaveAttribute('href', `https://sepolia.basescan.org/tx/${TX_HASH}`);
  await expect(page.locator('#account-gas')).toHaveText('412,345');
  await expect(page.locator('#account-cost')).toHaveText(/^about \$0\.0\d+$/);
  expect(sent).toHaveLength(1);
  expect(sent[0].factory).toBeTruthy();
  expect(String(sent[0].signature).length).toBe(2 + 5702 * 2);
  expect(String(sent[0].signature).slice(0, 42)).toBe(ACCOUNT_V2.authenticator.toLowerCase());
  expect(sent[0].paymasterData).toBe('0x1234');
  // A stub stops the verifier early, so the bundler's estimate (1.5M here) is not used: the measured limit is pinned.
  expect(BigInt(sent[0].verificationGasLimit as string)).toBe(ACCOUNT_V2_GAS.verificationDeploy);
  // The stub's bytes look like a signature's, so calldata gas and the L1 fee are estimated at their real size.
  const stub = Buffer.from(String((calls.find((c) => c.method === 'eth_estimateUserOperationGas')!.params[0] as { signature: string }).signature).slice(2), 'hex');
  expect(stub.length).toBe(5702);
  expect('0x' + stub.subarray(0, 20).toString('hex')).toBe(ACCOUNT_V2.authenticator.toLowerCase());
  expect(stub.subarray(20).filter((b) => b === 0).length).toBeLessThan(5682 / 50);
  // The signature covers this exact operation, paymaster data included, on Base Sepolia.
  const op = formatUserOperation(sent[0] as never);
  const hash = getUserOperationHash({ userOperation: op, entryPointAddress: '0x0000000071727De22E5E9d8BAf0edAc6f37da032', entryPointVersion: '0.7', chainId: 84532 });
  const pk = hexToBytes(`0x${await page.locator('#pk').textContent()}`);
  const signed = hexToBytes(op.signature);
  expect([...signed.subarray(20, 56)]).toEqual([...pk]);
  expect(await verify(pk, v2Message(hash), signed.subarray(56))).toBe(true);
  await expect(send(page)).toBeEnabled();
});

test('second send skips deployment', async ({ page }) => {
  const { sent } = await mock(page, { deployed: true });
  await ready(page);
  await send(page).click();
  await expect(page.locator('#account-status')).toHaveText(/included/, { timeout: 30_000 });
  expect(sent[0].factory ?? null).toBeNull();
  expect(BigInt(sent[0].verificationGasLimit as string)).toBe(ACCOUNT_V2_GAS.verification);
});

test('a send for an older key is dropped', async ({ page }) => {
  await mock(page, { sendDelayMs: 2_000 });
  await ready(page);
  await send(page).click();
  await expect(page.locator('#account-status')).toHaveText(/sending/, { timeout: 20_000 });
  await page.getByRole('button', { name: 'New key' }).click();
  await expect(page.locator('#pk')).toHaveText(/^[0-9a-f]{72}$/, { timeout: 20_000 });
  await page.waitForTimeout(4_000);
  await expect(page.locator('#account-status')).toHaveText('not sent');
  await expect(page.locator('#account-tx')).toBeHidden();
});

test('a recipient that is not an address is refused before signing', async ({ page }) => {
  const { calls } = await mock(page);
  await ready(page);
  await page.getByLabel('Send to').fill('0x123');
  await send(page).click();
  await expect(page.locator('#account-status')).toHaveText('not an address');
  expect(calls.some((c) => c.method.startsWith('pm_') || c.method.startsWith('eth_estimate') || c.method === 'eth_sendUserOperation')).toBe(false);
});

test('bundler error is shown and the button frees', async ({ page }) => {
  await mock(page, { bundler: (m) => (m === 'eth_sendUserOperation' ? { error: { code: -32500, message: 'AA33 reverted' } } : undefined) });
  await ready(page);
  await send(page).click();
  await expect(page.locator('#account-status')).toContainText('AA33 reverted', { timeout: 30_000 });
  await expect(send(page)).toBeEnabled();
});

test('a refused sponsorship says so', async ({ page }) => {
  await mock(page, { bundler: (m) => (m === 'pm_getPaymasterStubData' ? { error: { code: -32602, message: 'Insufficient sponsorship' } } : undefined) });
  await ready(page);
  await send(page).click();
  await expect(page.locator('#account-status')).toHaveText('sponsorship refused: Insufficient sponsorship', { timeout: 30_000 });
});

test('an unreachable bundler is reported within 30 s', async ({ page }) => {
  await mock(page, { bundler: () => 'abort' });
  await ready(page);
  await send(page).click();
  await expect(page.locator('#account-status')).toHaveText('couldn’t reach Pimlico. Try again shortly.', { timeout: 30_000 });
  await expect(send(page)).toBeEnabled();
});

test('a connection lost after sending says the operation was sent, not that it never arrived', async ({ page }) => {
  await mock(page, { bundler: (m) => (m === 'eth_getUserOperationReceipt' ? 'abort' : undefined) });
  await ready(page);
  await send(page).click();
  await expect(page.locator('#account-status')).toHaveText(`sent as ${OP_HASH.slice(0, 10)}…${OP_HASH.slice(-4)}; couldn’t confirm it yet`, { timeout: 30_000 });
  await expect(send(page)).toBeEnabled();
});

test('a saved seed brings back the same key; a bad one is refused', async ({ page }) => {
  await mock(page);
  await ready(page);
  const seed = '07'.repeat(32);
  const expected = Buffer.from((await generateKey(Buffer.from(seed, 'hex'))).publicKey).toString('hex');
  await page.locator('details.seed summary').click();
  await page.getByLabel('Use a saved seed').fill(seed);
  await page.getByRole('button', { name: 'Use seed' }).click();
  await expect(page.locator('#pk')).toHaveText(expected);
  await page.getByLabel('Use a saved seed').fill('xyz');
  await page.getByRole('button', { name: 'Use seed' }).click();
  await expect(page.locator('#seed-status')).toHaveText('not a 32-byte seed');
  await expect(page.locator('#pk')).toHaveText(expected);
});

test('an address with a broken checksum is refused before signing', async ({ page }) => {
  const { calls } = await mock(page);
  await ready(page);
  await page.getByLabel('Send to').fill('0xadeeb6c8c69Cab1cffc2710E78abc6E85E0d2cCF');
  await send(page).click();
  await expect(page.locator('#account-status')).toHaveText('the capital letters don’t match this address’s checksum');
  expect(calls.some((c) => c.method.startsWith('pm_') || c.method === 'eth_sendUserOperation')).toBe(false);
});

test('a key Pimlico refuses says so, not "try again"', async ({ page }) => {
  await mock(page, { pimlicoStatus: 401 });
  await ready(page);
  await send(page).click();
  await expect(page.locator('#account-status')).toHaveText('Pimlico refused the API key', { timeout: 30_000 });
});

test('Base Sepolia going down is not blamed on Pimlico', async ({ page }) => {
  let down = false;
  await mock(page, { rpcDown: () => down });
  await ready(page);
  await expect(page.locator('#account-address')).toHaveText(ACCOUNT);
  down = true;
  await send(page).click();
  await expect(page.locator('#account-status')).toHaveText('couldn’t reach Base Sepolia. Try again shortly.', { timeout: 30_000 });
});

test('an account error from the paymaster is not called a refused sponsorship', async ({ page }) => {
  await mock(page, { bundler: (m) => (m === 'pm_getPaymasterData' ? { error: { code: -32500, message: 'AA23 reverted (or OOG)' } } : undefined) });
  await ready(page);
  await send(page).click();
  await expect(page.locator('#account-status')).toContainText('AA23 reverted', { timeout: 30_000 });
  await expect(page.locator('#account-status')).not.toContainText('sponsorship refused');
});

test('Send is off while a new key is being made', async ({ page }) => {
  await mock(page);
  await ready(page);
  await expect(send(page)).toBeEnabled();
  const offDuringKeygen = await page.evaluate(() => {
    document.querySelector<HTMLButtonElement>('[data-action="keygen"]')!.click();
    return document.querySelector<HTMLButtonElement>('[data-action="account-send"]')!.disabled;
  });
  expect(offDuringKeygen).toBe(true);
  await expect(page.locator('#pk')).toHaveText(/^[0-9a-f]{72}$/, { timeout: 20_000 });
  await expect(send(page)).toBeEnabled();
});

test('a reverted operation shows its reason as text', async ({ page }) => {
  const reason = encodeErrorResult({ abi: parseAbi(['error Error(string)']), errorName: 'Error', args: ['qDEMO: at most 100 per mint'] });
  await mock(page, { receipt: { success: false, reason } });
  await ready(page);
  await send(page).click();
  await expect(page.locator('#account-status')).toHaveText('reverted: qDEMO: at most 100 per mint', { timeout: 30_000 });
});

test('a send right after the deploying one leaves out the factory, even if the RPC still sees no code', async ({ page }) => {
  const { sent } = await mock(page, { deployed: false });
  await ready(page);
  await send(page).click();
  await expect(page.locator('#account-status')).toHaveText(/included/, { timeout: 30_000 });
  await send(page).click();
  await expect.poll(() => sent.length, { timeout: 30_000 }).toBe(2);
  expect(sent[0].factory).toBeTruthy();
  expect(sent[1].factory ?? null).toBeNull();
  expect(BigInt(sent[1].verificationGasLimit as string)).toBe(ACCOUNT_V2_GAS.verification);
});

test('a recovery address becomes a scope-1 row of the account, and a bad one is refused', async ({ page }) => {
  const { calls } = await mock(page);
  await ready(page);
  await expect(page.locator('#account-address')).toHaveText(ACCOUNT);
  const guardian = '0x00000000000000000000000000000000000000ab';
  await page.getByLabel('Recovery address').fill(guardian);
  await page.getByLabel('Recovery address').blur();
  await expect.poll(() => calls.some((c) => c.method === 'base-sepolia:eth_call' && String((c.params[0] as { data: string }).data).includes('00000000000000000000000000000000000000000000000000000000000000ab'))).toBe(true);
  await page.getByLabel('Recovery address').fill('0x1234');
  await page.getByLabel('Recovery address').blur();
  await expect(page.locator('#account-address')).toHaveText('check the recovery address');
  await expect(send(page)).toBeDisabled();
});
