// A real ERC-4337 v0.7 handleOps, offline: EntryPoint's own code (vectors/entrypoint-v07.json) drives the account.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { beforeAll, expect, test } from 'vitest';
import { decodeFunctionResult, encodeFunctionData, getAddress, hexToString, parseAbi, toHex, type Hex } from 'viem';
import { entryPoint07Abi, getUserOperationHash, toPackedUserOperation, type UserOperation } from 'viem/account-abstraction';
import { ACCOUNT_ADDRESSES, ACCOUNT_GAS, ENTRYPOINT_V07, generateKey, userOpMessage, type Key } from '../src/index.js';
import { buildAccount } from '../../../scripts/account/build.mjs';
import { chain } from './chain.js';

const EP = JSON.parse(readFileSync(new URL('../../../vectors/entrypoint-v07.json', import.meta.url), 'utf8'));
const FACTORY = parseAbi(['function createAccount(bytes32 P, bytes32 root) returns (address)', 'function getAddress(bytes32 P, bytes32 root) view returns (address)']);
const ACCOUNT = parseAbi(['function executeBatch((address to, uint256 value, bytes data)[] calls)']);
const TOKEN = parseAbi(['function mint(address to, uint256 amount)', 'function transfer(address to, uint256 amount) returns (bool)', 'function balanceOf(address) view returns (uint256)']);
const E18 = 10n ** 18n;
const SINK = '0x000000000000000000000000000000000000dEaD';
const BENEFICIARY = '0x0000000000000000000000000000000000beef00';
const CHAIN_ID = 1; // the in-process EVM runs as chain id 1

let c: Awaited<ReturnType<typeof chain>>;
type Owner = { key: Key; account: Hex; P: Hex; root: Hex };
let me: Owner;
const words = (pk: Uint8Array) => {
  const w = (b: Uint8Array) => toHex(Uint8Array.from({ length: 32 }, (_, i) => b[i] ?? 0));
  return [w(pk.subarray(0, 18)), w(pk.subarray(18))] as const;
};

beforeAll(async () => {
  for (const { code, sha256 } of [EP.entryPoint, EP.senderCreator]) {
    expect(createHash('sha256').update(Buffer.from(code.slice(2), 'hex')).digest('hex')).toBe(sha256);
  }
  expect(EP.entryPoint.sha256).toBe('674d73ee2acf6d72a5b32b6e05150b9ddcfcee0429a0e7914929faccbc2bf4d5');
  expect(EP.senderCreator.sha256).toBe('46ce0a80a81a08523313640038083c3941ebb67909ec13b6ba257b0d3dc4a1db');
  c = await chain();
  await c.putCode(EP.entryPoint.address, EP.entryPoint.code);
  await c.putCode(EP.senderCreator.address, EP.senderCreator.code);
  const built = buildAccount();
  expect(getAddress(await c.create2(built.factory.initcode))).toBe(ACCOUNT_ADDRESSES.factory);
  expect(getAddress(await c.create2(built.token.initcode))).toBe(ACCOUNT_ADDRESSES.token);
  me = await owner();
}, 180_000);

/** A fresh key and its (not yet deployed) account, funded: no paymaster here, the account prefunds its own gas. */
async function owner(): Promise<Owner> {
  const key = await generateKey();
  const [P, root] = words(key.publicKey);
  const predicted = await c.call(ACCOUNT_ADDRESSES.factory, encodeFunctionData({ abi: FACTORY, functionName: 'getAddress', args: [P, root] }));
  const account = decodeFunctionResult({ abi: FACTORY, functionName: 'getAddress', data: predicted.ret });
  await c.fund(account, E18);
  return { key, account, P, root };
}

async function userOp(nonce: bigint, deploy: boolean, verificationGasLimit = 2_000_000n, { key, account, P, root } = me): Promise<UserOperation<'0.7'>> {
  const calls = [
    { to: ACCOUNT_ADDRESSES.token, value: 0n, data: encodeFunctionData({ abi: TOKEN, functionName: 'mint', args: [account, 100n * E18] }) },
    { to: ACCOUNT_ADDRESSES.token, value: 0n, data: encodeFunctionData({ abi: TOKEN, functionName: 'transfer', args: [SINK, 10n * E18] }) },
  ];
  const op: UserOperation<'0.7'> = {
    sender: account,
    nonce,
    ...(deploy ? { factory: ACCOUNT_ADDRESSES.factory, factoryData: encodeFunctionData({ abi: FACTORY, functionName: 'createAccount', args: [P, root] }) } : {}),
    callData: encodeFunctionData({ abi: ACCOUNT, functionName: 'executeBatch', args: [calls] }),
    callGasLimit: 300_000n,
    verificationGasLimit,
    preVerificationGas: 100_000n,
    maxFeePerGas: 1_000_000_000n,
    maxPriorityFeePerGas: 1_000_000_000n,
    signature: '0x',
  };
  const hash = getUserOperationHash({ userOperation: op, entryPointAddress: ENTRYPOINT_V07, entryPointVersion: '0.7', chainId: CHAIN_ID });
  const onChain = await c.call(ENTRYPOINT_V07, encodeFunctionData({ abi: entryPoint07Abi, functionName: 'getUserOpHash', args: [toPackedUserOperation(op)] }));
  expect(onChain.ret).toBe(hash); // the site hashes with viem; the EntryPoint must agree
  return { ...op, signature: toHex(key.sign(userOpMessage(hash))) };
}
const handleOps = (op: UserOperation<'0.7'>) =>
  c.call(ENTRYPOINT_V07, encodeFunctionData({ abi: entryPoint07Abi, functionName: 'handleOps', args: [[toPackedUserOperation(op)], BENEFICIARY] }));
const included = async (op: UserOperation<'0.7'>) => (await handleOps(op)).ok;
/** The smallest verificationGasLimit at which this signed operation goes through, found without committing it. */
async function leastVerificationGas(who: Owner, nonce: bigint, deploy: boolean): Promise<bigint> {
  let [lo, hi] = [20_000n, 2_000_000n];
  while (hi - lo > 500n) {
    const mid = (lo + hi) / 2n;
    if (await c.trial(async () => included(await userOp(nonce, deploy, mid, who)))) hi = mid;
    else lo = mid;
  }
  return hi;
}
const qdemo = async (a: Hex) => BigInt((await c.call(ACCOUNT_ADDRESSES.token, encodeFunctionData({ abi: TOKEN, functionName: 'balanceOf', args: [a] }))).ret);

test('a tampered signature is refused by the EntryPoint with AA24', async () => {
  const op = await userOp(0n, true);
  const bad = (op.signature.slice(0, 200) + (op.signature[200] === '0' ? '1' : '0') + op.signature.slice(201)) as Hex;
  const r = await handleOps({ ...op, signature: bad });
  expect(r.ok).toBe(false);
  expect(hexToString(r.ret)).toContain('AA24 signature error');
  expect(await c.code(me.account)).toBe('0x');
});

test('a signed batched operation deploys the account, mints and transfers', async () => {
  const r = await handleOps(await userOp(0n, true));
  expect(r.error).toBeUndefined();
  expect((await c.code(me.account)).length).toBeGreaterThan(2);
  expect(await qdemo(me.account)).toBe(90n * E18);
  expect(await qdemo(SINK)).toBe(10n * E18);
  console.log(`handleOps, first send (deploy + mint + transfer): ${r.gas} execution gas`);
});

test('the second operation, without deployment, moves more', async () => {
  const r = await handleOps(await userOp(1n, false));
  expect(r.error).toBeUndefined();
  expect(await qdemo(SINK)).toBe(20n * E18);
  console.log(`handleOps, later send (mint + transfer): ${r.gas} execution gas`);
});

// A bundler estimates from a stub signature, which stops the verifier at its first failed check, so its estimate is
// too low. The playground pins ACCOUNT_GAS instead; these limits must carry a real signature with room to spare.
test('the pinned verification gas carries a real signature, with and without deployment, with 20% to spare', async () => {
  for (let i = 0; i < 8; i++) {
    const who = await owner();
    const deploy = await leastVerificationGas(who, 0n, true);
    console.log(`least verificationGasLimit, first send: ${deploy}`);
    expect(deploy * 12n / 10n).toBeLessThanOrEqual(ACCOUNT_GAS.verificationDeploy);
    expect(await included(await userOp(0n, true, ACCOUNT_GAS.verificationDeploy, who))).toBe(true);
    const later = await leastVerificationGas(who, 1n, false);
    console.log(`least verificationGasLimit, later send: ${later}`);
    expect(later * 12n / 10n).toBeLessThanOrEqual(ACCOUNT_GAS.verification);
    expect(await included(await userOp(1n, false, ACCOUNT_GAS.verification, who))).toBe(true);
  }
}, 600_000);
