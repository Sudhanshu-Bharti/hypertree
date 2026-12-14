// The sphincs-160 set ethereum/lean-sphincs adopted in PR #90: 20-byte hashes, 159-bit security, 6,772-byte signatures.
// Not covered by the audit of the default set, and no verifier is deployed for it yet.
import { shake256 } from '@noble/hashes/sha3.js';
import { type Key, seedFrom, wrapKey } from './key.js';
import { load } from './wasm.js';

export const PARAMS = {
  scheme: 'leanSPHINCS',
  set: 'sphincs-160',
  upstream: 'ethereum/lean-sphincs',
  commit: 'b8baf1b',
  seedBytes: 32,
  publicKeyBytes: 40,
  messageBytes: 40,
  signatureBytes: 6772,
  /** Standard profile, in signing requests per key: repeated and failed requests count too. */
  signatureLimit: 130_687,
  /** Upstream's measured worst case for its verifier at `commit`, warm call (+2,500 cold). */
  verifyGasMax: 91_330,
  /** The upstream audit covers the default set (1758c48), not this one. */
  audited: false,
} as const;

/** Makes a Standard-profile key (≤ 130,687 signing requests) from a 32-byte seed, or a fresh random one. */
export async function generateKey(seed?: Uint8Array): Promise<Key> {
  const s = seedFrom(seed, PARAMS.seedBytes);
  const { Signer160 } = await load();
  return wrapKey(new Signer160(s), s, PARAMS.messageBytes);
}

/** Whether `signature` is a valid sphincs-160 signature of `message` under `publicKey`. Malformed input is invalid. */
export async function verify(publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array): Promise<boolean> {
  if (![publicKey, message, signature].every((x) => x instanceof Uint8Array)) return false;
  return (await load()).verify160(publicKey, message, signature);
}

/** This project's rule for signing text under this set: SHAKE256("hypertree:160:v1:" || utf8(text), 40). */
export function messageFromText(text: string): Uint8Array {
  return shake256(new TextEncoder().encode(`hypertree:160:v1:${text}`), { dkLen: PARAMS.messageBytes });
}
