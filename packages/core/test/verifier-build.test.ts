// The verifier we deploy must be byte-identical to the bytecode lfglabs-dev/lean-sphincs-audit formally verifies.
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { bytesToHex } from '@noble/hashes/utils.js';
import { buildAudited } from '../../../scripts/verifier/build.mjs';
import { verifierAddress } from '../../../scripts/verifier/address.mjs';
import { VERIFIER_ADDRESSES } from '../src/index.js';

const auditHex = readFileSync(new URL('../../../contracts/audited/LeanSphincs.deployed.hex', import.meta.url), 'utf8').trim();

test('runtime bytecode equals the audited artifact', () => {
  expect(bytesToHex(buildAudited().runtime)).toBe(auditHex.replace(/^0x/, ''));
}, 120_000);

test('Review Focus 5: different compiler settings are refused', () => {
  expect(() => buildAudited({ optimizer: { enabled: true, runs: 200 } })).toThrow(/audited/);
}, 120_000);

test('the CREATE2 address is the one the package publishes for Sepolia and Hoodi', () => {
  const addr = verifierAddress();
  expect(addr).toMatch(/^0x[0-9a-fA-F]{40}$/);
  expect(VERIFIER_ADDRESSES[11155111]).toBe(addr);
  expect(VERIFIER_ADDRESSES[560048]).toBe(addr);
}, 120_000);
