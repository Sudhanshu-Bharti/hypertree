// Signatures from core must pass upstream's EVM verifier (contracts/LeanSphincs.sol @ 1758c48, upstream's settings).
import { beforeAll, expect, test } from 'vitest';
import { generateKey, messageFromText, verifierCalldata } from '../src/index.js';
import { compile0839, deployVerifier } from './evm.js';

let call: Awaited<ReturnType<typeof deployVerifier>>;
beforeAll(async () => {
  call = await deployVerifier(compile0839());
}, 120_000);

test('upstream verifier (0.8.39 build) accepts core signatures within the gas bound and rejects tampering', async () => {
  const key = await generateKey();
  const m = messageFromText('gm from a quantum-safe key');
  const sig = key.sign(m);
  const good = await call(verifierCalldata(key.publicKey, m, sig));
  expect(good.ok).toBe(true);
  expect(good.gas).toBeLessThanOrEqual(82_988);
  for (const pos of [0, 17, 900, 5645]) {
    const bad = sig.slice();
    bad[pos] ^= 1;
    expect((await call(verifierCalldata(key.publicKey, m, bad))).ok).toBe(false);
  }
  expect((await call(verifierCalldata(key.publicKey, messageFromText('other'), sig))).ok).toBe(false);
});

test('the audited verifier (the bytecode we deploy) accepts core signatures and rejects tampering', async () => {
  const { buildAudited } = await import('../../../scripts/verifier/build.mjs');
  const audited = await deployVerifier(buildAudited().initcode);
  const key = await generateKey();
  const m = messageFromText('audited');
  const sig = key.sign(m);
  expect((await audited(verifierCalldata(key.publicKey, m, sig))).ok).toBe(true);
  const bad = sig.slice();
  bad[100] ^= 1;
  expect((await audited(verifierCalldata(key.publicKey, m, bad))).ok).toBe(false);
}, 120_000);
