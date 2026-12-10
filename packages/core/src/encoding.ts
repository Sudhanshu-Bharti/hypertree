import { keccak_256, shake256 } from '@noble/hashes/sha3.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { PARAMS } from './params.js';

export function expectBytes(value: unknown, length: number, what: string): Uint8Array {
  if (!(value instanceof Uint8Array)) throw new TypeError(`${what} must be a Uint8Array of ${length} bytes`);
  if (value.length !== length) throw new RangeError(`${what} must be ${length} bytes, got ${value.length}`);
  return value;
}

/**
 * quantum-sign's own text→message rule (not an upstream standard): SHAKE256("quantum-sign:v1:" || utf8(text)), 36 bytes.
 * Upstream signs exactly 36-byte messages and has not fixed a text encoding (ethereum/lean-sphincs#63).
 */
export function messageFromText(text: string): Uint8Array {
  return shake256(new TextEncoder().encode(`quantum-sign:v1:${text}`), { dkLen: PARAMS.messageBytes });
}

const SELECTOR = keccak_256(new TextEncoder().encode('verify(bytes32,bytes32,bytes32,bytes32,bytes)')).slice(0, 4);

/** Calldata for the EVM verifier's `verify(P, root, m0, m1, sig)`: the 18-byte key halves and the message tail left-aligned. */
export function verifierCalldata(publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array): `0x${string}` {
  expectBytes(publicKey, PARAMS.publicKeyBytes, 'publicKey');
  expectBytes(message, PARAMS.messageBytes, 'message');
  expectBytes(signature, PARAMS.signatureBytes, 'signature');
  const padded = Math.ceil(signature.length / 32) * 32;
  const out = new Uint8Array(4 + 6 * 32 + padded);
  const view = new DataView(out.buffer);
  out.set(SELECTOR, 0);
  out.set(publicKey.subarray(0, 18), 4); // P
  out.set(publicKey.subarray(18), 36); // root
  out.set(message.subarray(0, 32), 68); // m0
  out.set(message.subarray(32), 100); // m1
  view.setUint32(132 + 28, 5 * 32); // offset of the bytes argument
  view.setUint32(164 + 28, signature.length);
  out.set(signature, 196);
  return `0x${bytesToHex(out)}`;
}
