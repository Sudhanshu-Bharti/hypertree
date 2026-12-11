// The post-quantum account (contracts/account/): what its owner signs, and where it lives.

import { hexToBytes } from '@noble/hashes/utils.js';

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
