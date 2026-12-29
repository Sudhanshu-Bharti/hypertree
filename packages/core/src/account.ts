// The post-quantum account (contracts/account/): what its owner signs, and where it lives.

import { keccak_256 } from '@noble/hashes/sha3.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { expectBytes } from './encoding.js';

export const ENTRYPOINT_V07 = '0x0000000071727De22E5E9d8BAf0edAc6f37da032';

/** "QSA1": the tag that makes an account signature unusable as any other leanSPHINCS message. */
const TAG = Uint8Array.of(0x51, 0x53, 0x41, 0x31);

/** The 36-byte message an account owner signs: the ERC-4337 v0.7 userOpHash, then "QSA1". */
export function userOpMessage(userOpHash: Uint8Array | `0x${string}`): Uint8Array {
  const hash = typeof userOpHash === 'string' ? hexToBytes(userOpHash.slice(2)) : userOpHash;
  if (hash.length !== 32 || (typeof userOpHash === 'string' && userOpHash.length !== 66)) throw new Error('userOpHash must be 32 bytes');
  const m = new Uint8Array(36);
  m.set(hash);
  m.set(TAG, 32);
  return m;
}

/** Where the account factory and the qDEMO token land through the CREATE2 deployer (salt 0), on every chain. */
export const ACCOUNT_ADDRESSES = {
  factory: '0xfB0630870D8b63aFCf2AcBa5f82415eF27314F69',
  token: '0x890b10C91Ef7c4c258905F4EDfdC55ccFCEeC8d1',
} as const;

/**
 * verificationGasLimit for an operation from this account. Measured through EntryPoint v0.7 with real signatures
 * (test/account-handleops.test.ts): a later send needed 92,509 to 101,210, one that also deploys the account 591,376 to
 * 591,859. The spread is the verifier's, which depends on the signed hash and is bounded by PARAMS.verifyGasMax. Pinned
 * with over 35% to spare, because a bundler estimates from a stub signature, and a stub stops the verifier at its first
 * failed check. EntryPoint v0.7 does not charge for unused verification gas.
 */
export const ACCOUNT_GAS = { verification: 150_000n, verificationDeploy: 800_000n } as const;

// ---- account v2 (contracts/account/QsAccountV2.sol): PACE key rows behind an ERC-1967 proxy ----

/** Where v2's leanSPHINCS authenticator, account implementation and factory land (CREATE2 deployer, salt 0). */
export const ACCOUNT_V2 = {
  authenticator: '0x81b50A6597Cf8a8A26baF9c6ac68Ac4dc12A0637',
  implementation: '0xFe8bEA1dAbFD3AeeE84D8f75676aE74AF9Cb991d',
  factory: '0x6428E047b1856A9F74b30E44534a9bb6a59BFc38',
} as const;

/**
 * verificationGasLimit for a v2 operation, measured through EntryPoint v0.7 with real signatures over 8 keys
 * (test/account-v2.test.ts): a later send needed 100,243 to 100,726, one that also deploys the proxy 370,946. Pinned with
 * over 30% to spare, for the same reason as ACCOUNT_GAS: a bundler's estimate from a stub signature is too low.
 */
export const ACCOUNT_V2_GAS = { verification: 150_000n, verificationDeploy: 500_000n } as const;

const K1 = '0x0000000000000000000000000000000000000001';
type Hex = `0x${string}`;
export type ActorRow = { actorId: Hex; config: { authenticator: Hex; scope: number } };
const hex = (b: Uint8Array): Hex => `0x${bytesToHex(b)}`;

/** The 36-byte message a v2 key signs: the 32-byte hash, then four zero bytes (PACE's rule; EIP-8141 dropped it when it
 * moved to 40-byte messages). */
export function v2Message(hash: Uint8Array | Hex): Uint8Array {
  const m = userOpMessage(hash);
  m.fill(0, 32);
  return m;
}

/** A leanSPHINCS key's PACE actor id: keccak256 of its 36-byte public key. */
export const actorId = (publicKey: Uint8Array): Hex => hex(keccak_256(expectBytes(publicKey, 36, 'publicKey')));

/** The row that makes a leanSPHINCS key an admin (scope 0) of a v2 account. */
export const leanSphincsRow = (publicKey: Uint8Array, scope = 0): ActorRow => ({ actorId: actorId(publicKey), config: { authenticator: ACCOUNT_V2.authenticator, scope } });

/** The row of a secp256k1 key, by its address: scope 1 makes it a recovery key. */
export const k1Row = (address: Hex, scope: number): ActorRow => ({ actorId: `0x${address.slice(2).toLowerCase().padStart(64, '0')}`, config: { authenticator: K1, scope } });

/** A v2 signature: the authenticator's address, the public key, then the 5,646-byte leanSPHINCS signature. */
export function v2Signature(publicKey: Uint8Array, signature: Uint8Array): Hex {
  expectBytes(signature, 5646, 'signature');
  return `${ACCOUNT_V2.authenticator.toLowerCase()}${bytesToHex(expectBytes(publicKey, 36, 'publicKey'))}${bytesToHex(signature)}` as Hex;
}
