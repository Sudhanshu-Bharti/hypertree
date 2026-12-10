// Byte-for-byte agreement with upstream's reference signer (ethereum/lean-sphincs evm/sphincs.py @ 1758c48).
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { generateKey, verify } from '../src/index.js';

const vectors: { seed: string; publicKey: string; message: string; signature: string }[] = JSON.parse(
  readFileSync(new URL('../../../vectors/upstream-1758c48.json', import.meta.url), 'utf8'),
);

test('there are upstream vectors', () => expect(vectors.length).toBe(3));

test.each(vectors.map((v, i) => [i, v] as const))('vector %i: same key and signature as upstream', async (_, v) => {
  const key = await generateKey(hexToBytes(v.seed));
  expect(bytesToHex(key.publicKey)).toBe(v.publicKey);
  expect(bytesToHex(key.sign(hexToBytes(v.message)))).toBe(v.signature);
  expect(await verify(hexToBytes(v.publicKey), hexToBytes(v.message), hexToBytes(v.signature))).toBe(true);
});
