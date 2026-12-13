// The post-quantum account, factory and demo token, run in an in-process EVM against the audited verifier.
import { beforeAll, expect, test } from 'vitest';
import { decodeFunctionResult, encodeFunctionData, getAddress, keccak256, parseAbi, toHex, zeroHash, type Hex } from 'viem';
import { ACCOUNT_ADDRESSES, ACCOUNT_V2, ENTRYPOINT_V07, generateKey, userOpMessage, type Key } from '../src/index.js';
import { chain } from './chain.js';
import { accountAddresses, buildAccount } from '../../../scripts/account/build.mjs';

const ACCOUNT = parseAbi([
  'struct PackedUserOperation { address sender; uint256 nonce; bytes initCode; bytes callData; bytes32 accountGasLimits; uint256 preVerificationGas; bytes32 gasFees; bytes paymasterAndData; bytes signature; }',
  'function validateUserOp(PackedUserOperation op, bytes32 userOpHash, uint256 missingAccountFunds) returns (uint256)',
  'function execute(address to, uint256 value, bytes data)',
  'function executeBatch((address to, uint256 value, bytes data)[] calls)',
  'function publicKey() view returns (bytes32 P, bytes32 root)',
]);
const FACTORY = parseAbi(['function createAccount(bytes32 P, bytes32 root) returns (address)', 'function getAddress(bytes32 P, bytes32 root) view returns (address)']);
const TOKEN = parseAbi([
  'function mint(address to, uint256 amount)',
  'function transfer(address to, uint256 amount) returns (bool)',
  'function balanceOf(address) view returns (uint256)',
  'function name() view returns (string)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
]);
const E18 = 10n ** 18n;
const SINK = '0x000000000000000000000000000000000000dEaD';

let c: Awaited<ReturnType<typeof chain>>;
let built: ReturnType<typeof buildAccount>;
let factory: Hex, token: Hex, account: Hex, key: Key, P: Hex, root: Hex;

const words = (pk: Uint8Array) => {
  const w = (b: Uint8Array) => toHex(Uint8Array.from({ length: 32 }, (_, i) => b[i] ?? 0));
  return [w(pk.subarray(0, 18)), w(pk.subarray(18))] as const;
};
const op = (signature: Hex, sender = account) => ({
  sender, nonce: 0n, initCode: '0x' as Hex, callData: '0x' as Hex, accountGasLimits: zeroHash, preVerificationGas: 0n, gasFees: zeroHash, paymasterAndData: '0x' as Hex, signature,
});
const validate = (signature: Hex, hash: Hex, { from = ENTRYPOINT_V07 as string, missing = 0n } = {}) =>
  c.call(account, encodeFunctionData({ abi: ACCOUNT, functionName: 'validateUserOp', args: [op(signature), hash, missing] }), { from });
const result = (ret: Hex) => decodeFunctionResult({ abi: ACCOUNT, functionName: 'validateUserOp', data: ret });
const sign = (hash: Hex) => toHex(key.sign(userOpMessage(hash)));

beforeAll(async () => {
  built = buildAccount();
  c = await chain();
  factory = getAddress(await c.create2(built.factory.initcode));
  token = getAddress(await c.create2(built.token.initcode));
  const { factory: f, token: t } = accountAddresses();
  expect({ factory, token }).toEqual({ factory: f, token: t });
  key = await generateKey();
  [P, root] = words(key.publicKey);
  const made = await c.call(factory, encodeFunctionData({ abi: FACTORY, functionName: 'createAccount', args: [P, root] }));
  expect(made.ok).toBe(true);
  account = decodeFunctionResult({ abi: FACTORY, functionName: 'createAccount', data: made.ret });
}, 180_000);

test('the package pins the CREATE2 addresses the build produces', async () => {
  const { factory, token, authenticator, implementation, factoryV2 } = accountAddresses();
  expect(ACCOUNT_ADDRESSES).toEqual({ factory, token });
  expect(ACCOUNT_V2).toEqual({ authenticator, implementation, factory: factoryV2 });
});

test('a valid signature over userOpMessage(hash) validates (0)', async () => {
  const hash = keccak256(toHex('op 1'));
  const r = await validate(sign(hash), hash);
  expect(r.ok).toBe(true);
  expect(result(r.ret)).toBe(0n);
});

test('stub signature validates as failure without revert: flipped, empty, short, or for another hash', async () => {
  const hash = keccak256(toHex('op 2'));
  const good = sign(hash);
  const flipped = (good.slice(0, 100) + (good[100] === '0' ? '1' : '0') + good.slice(101)) as Hex;
  for (const sig of [flipped, '0x' as Hex, toHex(new Uint8Array(100)), toHex(new Uint8Array(5646)), sign(keccak256(toHex('other op')))]) {
    const r = await validate(sig, hash);
    expect(r.ok).toBe(true);
    expect(result(r.ret)).toBe(1n);
  }
});

test('only the EntryPoint may validate or execute', async () => {
  const hash = keccak256(toHex('op 3'));
  expect((await validate(sign(hash), hash, { from: SINK })).ok).toBe(false);
  expect((await c.call(account, encodeFunctionData({ abi: ACCOUNT, functionName: 'execute', args: [SINK, 0n, '0x'] }))).ok).toBe(false);
  expect((await c.call(account, encodeFunctionData({ abi: ACCOUNT, functionName: 'executeBatch', args: [[]] }))).ok).toBe(false);
});

test('validation pays the missing funds to the EntryPoint', async () => {
  await c.fund(account, E18);
  const hash = keccak256(toHex('op 4'));
  const before = await c.balance(ENTRYPOINT_V07);
  expect((await validate(sign(hash), hash, { missing: 1000n })).ok).toBe(true);
  expect((await c.balance(ENTRYPOINT_V07)) - before).toBe(1000n);
});

test('the account remembers its key; the factory is deterministic and idempotent', async () => {
  const pk = await c.call(account, encodeFunctionData({ abi: ACCOUNT, functionName: 'publicKey' }));
  expect(decodeFunctionResult({ abi: ACCOUNT, functionName: 'publicKey', data: pk.ret })).toEqual([P, root]);
  const predicted = await c.call(factory, encodeFunctionData({ abi: FACTORY, functionName: 'getAddress', args: [P, root] }));
  expect(decodeFunctionResult({ abi: FACTORY, functionName: 'getAddress', data: predicted.ret })).toBe(account);
  const again = await c.call(factory, encodeFunctionData({ abi: FACTORY, functionName: 'createAccount', args: [P, root] }));
  expect(again.ok).toBe(true);
  expect(decodeFunctionResult({ abi: FACTORY, functionName: 'createAccount', data: again.ret })).toBe(account);
});

test('execute and executeBatch from the EntryPoint mint and move qDEMO', async () => {
  const mint = encodeFunctionData({ abi: TOKEN, functionName: 'mint', args: [account, 100n * E18] });
  const transfer = encodeFunctionData({ abi: TOKEN, functionName: 'transfer', args: [SINK, 10n * E18] });
  const batch = encodeFunctionData({ abi: ACCOUNT, functionName: 'executeBatch', args: [[{ to: token, value: 0n, data: mint }, { to: token, value: 0n, data: transfer }]] });
  expect((await c.call(account, batch, { from: ENTRYPOINT_V07 })).ok).toBe(true);
  const bal = async (a: Hex) => BigInt((await c.call(token, encodeFunctionData({ abi: TOKEN, functionName: 'balanceOf', args: [a] }))).ret);
  expect(await bal(account)).toBe(90n * E18);
  expect(await bal(SINK)).toBe(10n * E18);
  // a failing inner call reverts the whole batch
  const tooMuch = encodeFunctionData({ abi: TOKEN, functionName: 'transfer', args: [SINK, 1000n * E18] });
  expect((await c.call(account, encodeFunctionData({ abi: ACCOUNT, functionName: 'execute', args: [token, 0n, tooMuch] }), { from: ENTRYPOINT_V07 })).ok).toBe(false);
});

test('qDEMO: name, symbol, decimals, and a 100-token cap per mint', async () => {
  const read = async (fn: 'name' | 'symbol' | 'decimals') =>
    decodeFunctionResult({ abi: TOKEN, functionName: fn, data: (await c.call(token, encodeFunctionData({ abi: TOKEN, functionName: fn }))).ret });
  expect(await read('name')).toBe('quantum-sign demo');
  expect(await read('symbol')).toBe('qDEMO');
  expect(await read('decimals')).toBe(18);
  expect((await c.call(token, encodeFunctionData({ abi: TOKEN, functionName: 'mint', args: [SINK, 100n * E18] }))).ok).toBe(true);
  expect((await c.call(token, encodeFunctionData({ abi: TOKEN, functionName: 'mint', args: [SINK, 100n * E18 + 1n] }))).ok).toBe(false);
});
