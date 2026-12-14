// Account v2 through EntryPoint v0.7's own code (vectors/entrypoint-v07.json), offline: PACE key rows, rotation,
// EIP-1271, delayed ECDSA recovery, the use count and upgrades.
import { readFileSync } from 'node:fs';
import { beforeAll, expect, test } from 'vitest';
import {
  concat, decodeFunctionResult, hexToBytes, encodeAbiParameters, encodeFunctionData, getAddress, hexToString, keccak256, pad, parseAbi,
  stringToHex, toHex, type Hex,
} from 'viem';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import { entryPoint07Abi, getUserOperationHash, toPackedUserOperation, type UserOperation } from 'viem/account-abstraction';
import { ACCOUNT_V2_GAS, ENTRYPOINT_V07, generateKey, type Key } from '../src/index.js';
import { accountAddresses, buildAccount } from '../../../scripts/account/build.mjs';
import { chain } from './chain.js';

const EP = JSON.parse(readFileSync(new URL('../../../vectors/entrypoint-v07.json', import.meta.url), 'utf8'));
const ROW = '(bytes32 actorId, (address authenticator, uint16 scope) config)';
const FACTORY = parseAbi([`function createAccount(${ROW}[] actors, uint256 salt) returns (address)`, `function getAddress(${ROW}[] actors, uint256 salt) view returns (address)`]);
const ACCOUNT = parseAbi([
  'function executeBatch((address to, uint256 value, bytes data)[] calls)',
  `function setActors(${ROW}[] updates)`,
  'function getActorConfig(bytes32 actorId) view returns ((address authenticator, uint16 scope))',
  'function actorStorage() view returns (bytes32)',
  'function isValidSignature(bytes32 hash, bytes signature) view returns (bytes4)',
  'function replaySafeHash(bytes32 hash) view returns (bytes32)',
  'function uses(bytes32 actorId) view returns (uint256)',
  'function recoveryHash(bytes32 actorId, address authenticator) view returns (bytes32)',
  'function startRecovery(bytes32 actorId, address authenticator, bytes signature)',
  'function finishRecovery()',
  'function cancelRecovery()',
  'function pendingRecovery() view returns (bytes32, address, uint64)',
  'function migrate(address newCode, bytes32[] actorIds, bytes setup)',
  'function supportsInterface(bytes4 id) view returns (bool)',
]);
const TOKEN = parseAbi(['function mint(address to, uint256 amount)', 'function balanceOf(address) view returns (uint256)']);
const BENEFICIARY = '0x0000000000000000000000000000000000beef00';
const K1 = '0x0000000000000000000000000000000000000001';
const PACE_SLOT = '0xfd70d183c06ec19cf5ac007748af081ec4f312067fd78305f38f191183671200';
const IMPL_SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';
const E18 = 10n ** 18n;
const DAY = 86_400n;

let c: Awaited<ReturnType<typeof chain>>;
let A: ReturnType<typeof accountAddresses>;
type Row = { actorId: Hex; config: { authenticator: Hex; scope: number } };
type Who = { key: Key; row: Row; account: Hex; first: Row[] };

const call = async (to: Hex, abi: any, functionName: string, args: unknown[] = []) => {
  const r = await c.call(to, encodeFunctionData({ abi, functionName, args } as never));
  if (!r.ok) throw new Error(`${functionName} reverted`);
  return decodeFunctionResult({ abi, functionName, data: r.ret } as never) as any;
};
const pqRow = (key: Key, scope = 0): Row => ({ actorId: keccak256(key.publicKey), config: { authenticator: A.authenticator, scope } });
const k1Row = (address: Hex, scope: number): Row => ({ actorId: pad(address), config: { authenticator: K1, scope } });
const pqSig = (key: Key, hash: Hex): Hex => concat([A.authenticator, toHex(key.publicKey), toHex(key.sign(hexToBytes(concat([hash, '0x00000000']))))]);

beforeAll(async () => {
  c = await chain();
  await c.putCode(EP.entryPoint.address, EP.entryPoint.code);
  await c.putCode(EP.senderCreator.address, EP.senderCreator.code);
  const built = buildAccount();
  A = accountAddresses();
  for (const name of ['token', 'authenticator', 'implementation', 'factoryV2'] as const) {
    expect(getAddress(await c.create2(built[name].initcode))).toBe(A[name]);
  }
}, 180_000);

async function who(extra: Row[] = []): Promise<Who> {
  const key = await generateKey();
  const row = pqRow(key);
  const first = [row, ...extra];
  const account = await call(A.factoryV2, FACTORY, 'getAddress', [first, 0n]);
  await c.fund(account, E18);
  return { key, row, account, first };
}

async function op(w: Who, nonce: bigint, calls: { to: Hex; data: Hex }[], sign: (h: Hex) => Hex | Promise<Hex> = (h) => pqSig(w.key, h), deploy = nonce === 0n, verificationGasLimit = 2_000_000n): Promise<UserOperation<'0.7'>> {
  const o: UserOperation<'0.7'> = {
    sender: w.account,
    nonce,
    ...(deploy ? { factory: A.factoryV2, factoryData: encodeFunctionData({ abi: FACTORY, functionName: 'createAccount', args: [w.first, 0n] }) } : {}),
    callData: encodeFunctionData({ abi: ACCOUNT, functionName: 'executeBatch', args: [calls.map((x) => ({ ...x, value: 0n }))] }),
    callGasLimit: 500_000n,
    verificationGasLimit,
    preVerificationGas: 100_000n,
    maxFeePerGas: 1_000_000_000n,
    maxPriorityFeePerGas: 1_000_000_000n,
    signature: '0x',
  };
  const hash = getUserOperationHash({ userOperation: o, entryPointAddress: ENTRYPOINT_V07, entryPointVersion: '0.7', chainId: 1 });
  return { ...o, signature: await sign(hash) };
}
const handleOps = (o: UserOperation<'0.7'>) =>
  c.call(ENTRYPOINT_V07, encodeFunctionData({ abi: entryPoint07Abi, functionName: 'handleOps', args: [[toPackedUserOperation(o)], BENEFICIARY] }));
const mint = (w: Who) => ({ to: A.token, data: encodeFunctionData({ abi: TOKEN, functionName: 'mint', args: [w.account, 100n * E18] }) });
const self = (w: Who, functionName: string, args: unknown[]) => ({ to: w.account, data: encodeFunctionData({ abi: ACCOUNT, functionName, args } as never) });
const ok = async (o: UserOperation<'0.7'>) => {
  const r = await handleOps(o);
  if (!r.ok) throw new Error(`handleOps failed: ${hexToString(r.ret).replace(/[^\x20-\x7e]/g, '')}`);
  return r;
};
const refused = async (o: UserOperation<'0.7'>) => {
  const r = await handleOps(o);
  expect(r.ok).toBe(false);
  expect(hexToString(r.ret)).toContain('AA24 signature error');
};

test('a first operation deploys the proxy at getAddress and acts', async () => {
  const w = await who();
  const r = await ok(await op(w, 0n, [mint(w)]));
  expect(await call(A.token, TOKEN, 'balanceOf', [w.account])).toBe(100n * E18);
  expect(getAddress(`0x${(await c.storage(w.account, IMPL_SLOT)).slice(26)}`)).toBe(A.implementation);
  console.log(`v2 handleOps, first op (deploy + mint): ${r.gas} execution gas`);
});

test('malformed signatures fail validation with AA24 and never revert inside it', async () => {
  const w = await who();
  const stranger = await generateKey();
  for (const sign of [
    () => '0x' as Hex,
    () => toHex(new Uint8Array(100)),
    (h: Hex) => concat([K1, pqSig(w.key, h).slice(42) as Hex]), // right data, wrong authenticator
    (h: Hex) => pqSig(stranger, h), // a key with no row
    (h: Hex) => pqSig(w.key, h).slice(0, -2) as Hex, // one byte short
  ]) await refused(await op(w, 0n, [mint(w)], sign));
});

test('rotation: a batch adds a new key and removes the old one', async () => {
  const w = await who();
  await ok(await op(w, 0n, [mint(w)]));
  const next = await generateKey();
  const remove = { actorId: w.row.actorId, config: { authenticator: '0x0000000000000000000000000000000000000000' as Hex, scope: 0 } };
  await ok(await op(w, 1n, [self(w, 'setActors', [[pqRow(next), remove]])]));
  await refused(await op(w, 2n, [mint(w)]));
  await ok(await op(w, 2n, [mint(w)], (h) => pqSig(next, h)));
});

test('setActors is the account’s alone, and the last admin stays', async () => {
  const w = await who();
  await ok(await op(w, 0n, [mint(w)]));
  const direct = await c.call(w.account, encodeFunctionData({ abi: ACCOUNT, functionName: 'setActors', args: [[pqRow(await generateKey())]] }));
  expect(direct.ok).toBe(false);
  const remove = { actorId: w.row.actorId, config: { authenticator: '0x0000000000000000000000000000000000000000' as Hex, scope: 0 } };
  const r = await handleOps(await op(w, 1n, [self(w, 'setActors', [[remove]])]));
  expect(r.ok).toBe(true); // the op is included, its call reverts: the row stays
  expect((await call(w.account, ACCOUNT, 'getActorConfig', [w.row.actorId])).authenticator).toBe(getAddress(A.authenticator));
});

test('EIP-1271 accepts an admin signature over the replay-safe hash only', async () => {
  const guardian = privateKeyToAccount(generatePrivateKey());
  const w = await who([k1Row(guardian.address, 1)]);
  await ok(await op(w, 0n, [mint(w)]));
  const h = keccak256(stringToHex('hello'));
  const safe = await call(w.account, ACCOUNT, 'replaySafeHash', [h]);
  expect(safe).not.toBe(h);
  expect(await call(w.account, ACCOUNT, 'isValidSignature', [h, pqSig(w.key, safe)])).toBe('0x1626ba7e');
  expect(await call(w.account, ACCOUNT, 'isValidSignature', [h, pqSig(w.key, h)])).toBe('0xffffffff');
  const k1 = concat([K1, await guardian.sign({ hash: safe })]);
  expect(await call(w.account, ACCOUNT, 'isValidSignature', [h, k1])).toBe('0xffffffff'); // a recovery row is not an admin
  expect(await call(w.account, ACCOUNT, 'isValidSignature', [h, '0x'])).toBe('0xffffffff');
});

test('recovery: a scope-1 ECDSA key replaces the admins only after 3 days, and an admin can cancel', async () => {
  const guardian = privateKeyToAccount(generatePrivateKey());
  const w = await who([k1Row(guardian.address, 1)]);
  await ok(await op(w, 0n, [mint(w)]));
  // the recovery key cannot act as an admin
  await refused(await op(w, 1n, [mint(w)], async (h) => concat([K1, await guardian.sign({ hash: h })])));
  const fresh = await generateKey();
  const start = async () => {
    const hash = await call(w.account, ACCOUNT, 'recoveryHash', [pqRow(fresh).actorId, A.authenticator]);
    return c.call(w.account, encodeFunctionData({ abi: ACCOUNT, functionName: 'startRecovery', args: [pqRow(fresh).actorId, A.authenticator, concat([K1, await guardian.sign({ hash })])] }));
  };
  const finish = () => c.call(w.account, encodeFunctionData({ abi: ACCOUNT, functionName: 'finishRecovery' }));
  // a stranger's signature can't start it
  const stranger = privateKeyToAccount(generatePrivateKey());
  const hash0 = await call(w.account, ACCOUNT, 'recoveryHash', [pqRow(fresh).actorId, A.authenticator]);
  expect((await c.call(w.account, encodeFunctionData({ abi: ACCOUNT, functionName: 'startRecovery', args: [pqRow(fresh).actorId, A.authenticator, concat([K1, await stranger.sign({ hash: hash0 })])] }))).ok).toBe(false);
  // started, cancelled by the admin
  expect((await start()).ok).toBe(true);
  await ok(await op(w, 1n, [self(w, 'cancelRecovery', [])]));
  c.warp(3n * DAY + 1n);
  expect((await finish()).ok).toBe(false);
  // started again: too early, then on time
  expect((await start()).ok).toBe(true);
  c.warp(3n * DAY - 10n);
  expect((await finish()).ok).toBe(false);
  c.warp(20n);
  expect((await finish()).ok).toBe(true);
  await refused(await op(w, 2n, [mint(w)]));
  await ok(await op(w, 2n, [mint(w)], (h) => pqSig(fresh, h)));
  expect((await call(w.account, ACCOUNT, 'getActorConfig', [k1Row(guardian.address, 1).actorId])).scope).toBe(1); // the guardian stays
});

test('removing the recovery row stops a recovery it already started', async () => {
  const guardian = privateKeyToAccount(generatePrivateKey());
  const w = await who([k1Row(guardian.address, 1)]);
  await ok(await op(w, 0n, [mint(w)]));
  const fresh = pqRow(await generateKey());
  const hash = await call(w.account, ACCOUNT, 'recoveryHash', [fresh.actorId, A.authenticator]);
  const started = await c.call(w.account, encodeFunctionData({ abi: ACCOUNT, functionName: 'startRecovery', args: [fresh.actorId, A.authenticator, concat([K1, await guardian.sign({ hash })])] }));
  expect(started.ok).toBe(true);
  const remove = { actorId: k1Row(guardian.address, 1).actorId, config: { authenticator: '0x0000000000000000000000000000000000000000' as Hex, scope: 0 } };
  await ok(await op(w, 1n, [self(w, 'setActors', [[remove]])]));
  c.warp(3n * DAY + 1n);
  expect((await c.call(w.account, encodeFunctionData({ abi: ACCOUNT, functionName: 'finishRecovery' }))).ok).toBe(false);
  await ok(await op(w, 2n, [mint(w)])); // the admin is still the admin
});

test('only an ECDSA row can start a recovery: a scope-1 leanSPHINCS row is refused', async () => {
  const helper = await generateKey();
  const w = await who([pqRow(helper, 1)]);
  await ok(await op(w, 0n, [mint(w)]));
  const fresh = pqRow(await generateKey());
  const hash = await call(w.account, ACCOUNT, 'recoveryHash', [fresh.actorId, A.authenticator]);
  const r = await c.call(w.account, encodeFunctionData({ abi: ACCOUNT, functionName: 'startRecovery', args: [fresh.actorId, A.authenticator, pqSig(helper, hash)] }));
  expect(r.ok).toBe(false);
});

test('each operation counts against its key, and a key at 340,000 is refused', async () => {
  const w = await who();
  await ok(await op(w, 0n, [mint(w)]));
  await ok(await op(w, 1n, [mint(w)]));
  expect(await call(w.account, ACCOUNT, 'uses', [w.row.actorId])).toBe(2n);
  const base = BigInt(keccak256(encodeAbiParameters([{ type: 'uint256' }], [BigInt(keccak256(stringToHex('quantumsign.uses'))) - 1n]))) & ~0xffn;
  const slot = keccak256(encodeAbiParameters([{ type: 'bytes32' }, { type: 'uint256' }], [w.row.actorId, base]));
  expect(BigInt(await c.storage(w.account, slot))).toBe(2n);
  await c.putStorage(w.account, slot, toHex(339_999n, { size: 32 }));
  await ok(await op(w, 2n, [mint(w)]));
  await refused(await op(w, 3n, [mint(w)]));
});

test('rows sit where PACE puts them, and the account reports the interface', async () => {
  const w = await who();
  await ok(await op(w, 0n, [mint(w)]));
  expect(await call(w.account, ACCOUNT, 'actorStorage')).toBe(PACE_SLOT);
  const slot = keccak256(encodeAbiParameters([{ type: 'bytes32' }, { type: 'bytes32' }], [w.row.actorId, PACE_SLOT]));
  expect(await c.storage(w.account, slot)).toBe(pad(A.authenticator).toLowerCase());
  const counts = await c.storage(w.account, toHex(BigInt(PACE_SLOT) + 1n, { size: 32 }));
  expect(BigInt(counts)).toBe((1n << 128n) | 1n); // one row, one admin
  const IACCOUNT_ACTORS = '0x' + ['getActorConfig(bytes32)', 'getSignerConfig(bytes32,bytes)', `setActors((bytes32,(address,uint16))[])`, 'actorStorage()', 'migrate(address,bytes32[],bytes)']
    .map((s) => BigInt(keccak256(stringToHex(s)).slice(0, 10))).reduce((a, b) => a ^ b).toString(16).padStart(8, '0');
  expect(await call(w.account, ACCOUNT, 'supportsInterface', [IACCOUNT_ACTORS])).toBe(true);
});

test('migrate moves the account to new code and keeps its rows; code-less targets are refused', async () => {
  const w = await who();
  await ok(await op(w, 0n, [mint(w)]));
  const second = getAddress(await c.call('0x4e59b44847b379578588920cA78FbF26c0B4956C', concat([pad('0x01'), toHex(buildAccount().implementation.initcode)])).then((r) => r.ret));
  await ok(await op(w, 1n, [self(w, 'migrate', [second, [], '0x'])]));
  expect(getAddress(`0x${(await c.storage(w.account, IMPL_SLOT)).slice(26)}`)).toBe(second);
  await ok(await op(w, 2n, [mint(w)]));
  const r = await handleOps(await op(w, 3n, [self(w, 'migrate', ['0x000000000000000000000000000000000000dEaD', [], '0x'])]));
  expect(r.ok).toBe(true); // included; the call reverted
  expect(getAddress(`0x${(await c.storage(w.account, IMPL_SLOT)).slice(26)}`)).toBe(second);
});

// A bundler estimates from a stub signature, which stops the verifier at its first failed check, so its estimate is
// too low: the site pins ACCOUNT_V2_GAS. It must carry a real signature with 20% to spare.
test('the pinned v2 verification gas carries a real signature, with and without deployment, with 20% to spare', async () => {
  const least = async (w: Who, nonce: bigint) => {
    let [lo, hi] = [20_000n, 2_000_000n];
    while (hi - lo > 500n) {
      const mid = (lo + hi) / 2n;
      if (await c.trial(async () => (await handleOps(await op(w, nonce, [mint(w)], undefined, nonce === 0n, mid))).ok)) hi = mid;
      else lo = mid;
    }
    return hi;
  };
  for (let i = 0; i < 8; i++) {
    const w = await who();
    const deploy = await least(w, 0n);
    expect(deploy * 12n / 10n).toBeLessThanOrEqual(ACCOUNT_V2_GAS.verificationDeploy);
    await ok(await op(w, 0n, [mint(w)], undefined, true, ACCOUNT_V2_GAS.verificationDeploy));
    const later = await least(w, 1n);
    expect(later * 12n / 10n).toBeLessThanOrEqual(ACCOUNT_V2_GAS.verification);
    await ok(await op(w, 1n, [mint(w)], undefined, false, ACCOUNT_V2_GAS.verification));
    console.log(`least verificationGasLimit v2: first ${deploy}, later ${later}`);
  }
}, 900_000);
