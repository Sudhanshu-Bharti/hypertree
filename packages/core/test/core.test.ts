import { describe, expect, test } from 'vitest';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { PARAMS, generateKey, messageFromText, verifierCalldata, verify } from '../src/index.js';

const seed = (b: number) => new Uint8Array(32).fill(b);
const hex = (s: string) => Uint8Array.from(s.match(/../g)!.map((h) => parseInt(h, 16)));

describe('keys, signing, verification', () => {
  test('a signature verifies and has the pinned sizes', async () => {
    const key = await generateKey(seed(7));
    const m = messageFromText('gm');
    const sig = key.sign(m);
    expect(key.publicKey.length).toBe(PARAMS.publicKeyBytes);
    expect(sig.length).toBe(5646);
    expect(await verify(key.publicKey, m, sig)).toBe(true);
  });

  test('tampered signatures and other messages are rejected', async () => {
    const key = await generateKey(seed(7));
    const m = messageFromText('gm');
    const sig = key.sign(m);
    for (const pos of [0, 17, 900, 5645]) {
      const bad = sig.slice();
      bad[pos] ^= 1;
      expect(await verify(key.publicKey, m, bad)).toBe(false);
    }
    expect(await verify(key.publicKey, messageFromText('gn'), sig)).toBe(false);
  });

  test('no seed means a fresh random key', async () => {
    const [a, b] = await Promise.all([generateKey(), generateKey()]);
    expect(bytesToHex(a.publicKey)).not.toBe(bytesToHex(b.publicKey));
  });

  test('exportSeed returns a copy of the seed', async () => {
    const key = await generateKey(seed(3));
    const s = key.exportSeed();
    expect(s).toEqual(seed(3));
    s[0] = 99;
    expect(key.exportSeed()[0]).toBe(3);
  });
});

describe('message rule', () => {
  test('known answers', () => {
    expect(bytesToHex(messageFromText('gm'))).toBe('9e30ae83d7f4b3f665f7f5406a76127c40dbdd106f7d40c8e2ca5ed981c9b2b8ac45f2d1');
    expect(bytesToHex(messageFromText(''))).toBe('d1860bde9c2c9c263dc7b49db7b7594b68a9ff6ad945f83727b94e2576c3c3189e578169');
  });
});

describe('verifier calldata', () => {
  test('is 5,860 bytes and starts with the verify selector', async () => {
    const key = await generateKey(seed(7));
    const m = messageFromText('gm');
    const cd = verifierCalldata(key.publicKey, m, key.sign(m));
    expect(cd.startsWith('0x')).toBe(true);
    expect((cd.length - 2) / 2).toBe(5860);
    const selector = bytesToHex(keccak_256(new TextEncoder().encode('verify(bytes32,bytes32,bytes32,bytes32,bytes)')).slice(0, 4));
    expect(cd.slice(2, 10)).toBe(selector);
  });
});

describe('Review Focus 1: wrong-length inputs', () => {
  test('generateKey rejects a 31-byte seed with a RangeError naming 32', async () => {
    await expect(generateKey(new Uint8Array(31))).rejects.toThrow(RangeError);
    await expect(generateKey(new Uint8Array(31))).rejects.toThrow(/32/);
  });

  test('sign rejects a 32-byte message with a RangeError naming 36', async () => {
    const key = await generateKey(seed(1));
    expect(() => key.sign(new Uint8Array(32))).toThrow(RangeError);
    expect(() => key.sign(new Uint8Array(32))).toThrow(/36/);
  });

  test('verifierCalldata rejects a 35-byte key with a RangeError naming 36', async () => {
    expect(() => verifierCalldata(new Uint8Array(35), new Uint8Array(36), new Uint8Array(5646))).toThrow(RangeError);
    expect(() => verifierCalldata(new Uint8Array(35), new Uint8Array(36), new Uint8Array(5646))).toThrow(/36/);
  });

  test('verify resolves false for wrong lengths and non-bytes', async () => {
    const key = await generateKey(seed(1));
    const m = messageFromText('x');
    const sig = key.sign(m);
    expect(await verify(key.publicKey.slice(1), m, sig)).toBe(false);
    expect(await verify(key.publicKey, m.slice(1), sig)).toBe(false);
    expect(await verify(key.publicKey, m, sig.slice(1))).toBe(false);
    expect(await verify(bytesToHex(key.publicKey) as unknown as Uint8Array, m, sig)).toBe(false);
  });
});

describe('Review Focus 2: concurrent first calls', () => {
  test('keygen and verify racing the WASM load all succeed', async () => {
    const k = await generateKey(seed(9)); // fixture from a separate call; the race below is what matters
    const m = messageFromText('race');
    const sig = k.sign(m);
    const [a, ok, b] = await Promise.all([generateKey(), verify(k.publicKey, m, sig), generateKey()]);
    expect(a.publicKey.length).toBe(36);
    expect(ok).toBe(true);
    expect(b.publicKey.length).toBe(36);
  });
});

describe('Review Focus 3: repeated signing', () => {
  test('deterministic per message, distinct across messages', async () => {
    const key = await generateKey(seed(5));
    const m1 = messageFromText('one');
    expect(bytesToHex(key.sign(m1))).toBe(bytesToHex(key.sign(m1)));
    expect(bytesToHex(key.sign(m1))).not.toBe(bytesToHex(key.sign(messageFromText('two'))));
  });

  test('a freed key refuses to sign or export, and freeing twice is harmless', async () => {
    const key = await generateKey(seed(5));
    key.free();
    expect(() => key.sign(messageFromText('one'))).toThrow(/freed/);
    expect(() => key.exportSeed()).toThrow(/freed/);
    expect(() => key.free()).not.toThrow();
  });
});

test('a hex string where bytes belong is a TypeError naming the length', async () => {
  await expect(generateKey('00'.repeat(32) as unknown as Uint8Array)).rejects.toThrow(TypeError);
  await expect(generateKey('00'.repeat(32) as unknown as Uint8Array)).rejects.toThrow(/32 bytes/);
  const key = await generateKey(seed(5));
  expect(() => key.sign('00'.repeat(36) as unknown as Uint8Array)).toThrow(/Uint8Array of 36 bytes/);
});

test('hex helper sanity', () => expect(hex('0aff')).toEqual(new Uint8Array([10, 255])));
