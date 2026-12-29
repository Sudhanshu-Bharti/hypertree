// The sphincs-160 set (ethereum/lean-sphincs @ 27c690a) against upstream's own Python signer, byte for byte. The vectors
// were made at b8baf1b; evm/ and formal/Scheme/ are the same in both commits.
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { generateKey, messageFromText, sphincs160, verify } from '../src/index.js';

const VECTORS: { seed: string; publicKey: string; message: string; signature: string }[] = JSON.parse(
  readFileSync(new URL('../../../vectors/upstream-b8baf1b.json', import.meta.url), 'utf8'),
);
const bytes = (hex: string) => Uint8Array.from(Buffer.from(hex, 'hex'));
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

test('PARAMS describe the 27c690a set', () => {
  expect(sphincs160.PARAMS).toMatchObject({
    commit: '27c690a',
    seedBytes: 32,
    publicKeyBytes: 40,
    messageBytes: 40,
    signatureBytes: 6772,
    signatureLimit: 130_687,
    audited: false,
  });
});

test.each(VECTORS.map((v, i) => [i, v] as const))('upstream vector %i: same key, same signature', async (_, v) => {
  const key = await sphincs160.generateKey(bytes(v.seed));
  expect(hex(key.publicKey)).toBe(v.publicKey);
  const sig = key.sign(bytes(v.message));
  expect(hex(sig)).toBe(v.signature);
  expect(await sphincs160.verify(key.publicKey, bytes(v.message), sig)).toBe(true);
  key.free();
});

test('a tampered or wrong-length input is invalid, and a wrong-length message is refused', async () => {
  const v = VECTORS[0];
  const [pk, m, sig] = [bytes(v.publicKey), bytes(v.message), bytes(v.signature)];
  const bad = sig.slice();
  bad[100] ^= 1;
  expect(await sphincs160.verify(pk, m, bad)).toBe(false);
  expect(await sphincs160.verify(pk, m, sig.slice(1))).toBe(false);
  expect(await sphincs160.verify(pk.slice(1), m, sig)).toBe(false);
  const key = await sphincs160.generateKey(bytes(v.seed));
  expect(() => key.sign(new Uint8Array(36))).toThrow(/40 bytes/);
  key.free();
});

test('the two sets never accept each other', async () => {
  const v = VECTORS[0];
  expect(await verify(bytes(v.publicKey), bytes(v.message), bytes(v.signature))).toBe(false);
  const old = await generateKey(new Uint8Array(32));
  const m = messageFromText('gm');
  expect(await sphincs160.verify(old.publicKey, m, old.sign(m))).toBe(false);
  old.free();
});

test('messageFromText is 40 bytes and domain-separated from the default set', () => {
  const m = sphincs160.messageFromText('gm');
  expect(m.length).toBe(40);
  expect(hex(m.slice(0, 36))).not.toBe(hex(messageFromText('gm')));
});
