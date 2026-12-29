// The sphincs-160 set ethereum/lean-sphincs adopted in PR #90: 20-byte hashes, 159-bit security, 6,772-byte signatures.
// EIP-8141 specifies it since 20 December 2026. Its upstream audit is not finished, and no verifier is deployed for it yet.
import { shake256 } from '@noble/hashes/sha3.js';
import { type Key, seedFrom, wrapKey } from './key.js';
import { load } from './wasm.js';

export const PARAMS = {
  scheme: 'leanSPHINCS',
  set: 'sphincs-160',
  upstream: 'ethereum/lean-sphincs',
  commit: '27c690a',
  seedBytes: 32,
  publicKeyBytes: 40,
  messageBytes: 40,
  signatureBytes: 6772,
  /** Standard profile, in signing requests per key: repeated and failed requests count too. */
  signatureLimit: 130_687,
  /** Upstream's measured worst case for its Solidity verifier at `commit`, warm call (+2,500 cold). The Geas verifier that
   * replaced it (ethereum/lean-sphincs#120) measures 80,783 to 80,861 for a valid signature. */
  verifyGasMax: 91_330,
  /** Under upstream audit, not finished. The formally verified bytecode is the default set's (1758c48). */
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
