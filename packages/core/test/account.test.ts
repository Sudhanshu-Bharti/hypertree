import { expect, test } from 'vitest';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { ACCOUNT_V2, ENTRYPOINT_V07, actorId, k1Row, leanSphincsRow, userOpMessage, v2Message, v2Signature } from '../src/index.js';

const hash = Uint8Array.from({ length: 32 }, (_, i) => i + 1);
const hex = `0x${Buffer.from(hash).toString('hex')}` as const;

test('userOpMessage is the 32-byte userOpHash followed by "QSA1"', () => {
  const m = userOpMessage(hash);
  expect(m.length).toBe(36);
  expect([...m.subarray(0, 32)]).toEqual([...hash]);
  expect([...m.subarray(32)]).toEqual([0x51, 0x53, 0x41, 0x31]);
});

test('userOpMessage takes hex and bytes alike, and refuses anything but 32 bytes', () => {
  expect(userOpMessage(hex)).toEqual(userOpMessage(hash));
  expect(() => userOpMessage(hash.subarray(0, 31))).toThrow(/32 bytes/);
  expect(() => userOpMessage('0x1234')).toThrow(/32 bytes/);
});

test('exports the EntryPoint v0.7 address', () => {
  expect(ENTRYPOINT_V07).toBe('0x0000000071727De22E5E9d8BAf0edAc6f37da032');
});

test('v2Message is the 32-byte hash followed by four zero bytes (EIP-8141 and PACE)', () => {
  const m = v2Message(hex);
  expect(m.length).toBe(36);
  expect([...m.subarray(0, 32)]).toEqual([...hash]);
  expect([...m.subarray(32)]).toEqual([0, 0, 0, 0]);
  expect(() => v2Message('0x1234')).toThrow(/32 bytes/);
});

test('v2 rows and signatures follow PACE: id keccak256(pk), signature authenticator || pk || sig', () => {
  const pk = Uint8Array.from({ length: 36 }, (_, i) => i);
  const id = actorId(pk);
  expect(id).toBe('0x' + Buffer.from(keccak_256(pk)).toString('hex'));
  expect(leanSphincsRow(pk)).toEqual({ actorId: id, config: { authenticator: ACCOUNT_V2.authenticator, scope: 0 } });
  expect(k1Row('0x00000000000000000000000000000000000000aB', 1)).toEqual({
    actorId: '0x00000000000000000000000000000000000000000000000000000000000000ab', config: { authenticator: '0x0000000000000000000000000000000000000001', scope: 1 },
  });
  const sig = v2Signature(pk, new Uint8Array(5646).fill(7));
  expect((sig.length - 2) / 2).toBe(5702);
  expect(sig.slice(0, 42).toLowerCase()).toBe(ACCOUNT_V2.authenticator.toLowerCase());
  expect(() => v2Signature(pk, new Uint8Array(10))).toThrow(/5646 bytes/);
});
