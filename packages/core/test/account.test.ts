import { expect, test } from 'vitest';
import { ENTRYPOINT_V07, userOpMessage } from '../src/index.js';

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
