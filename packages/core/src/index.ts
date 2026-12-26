import { type Key, seedFrom, wrapKey } from './key.js';
import { PARAMS } from './params.js';
import { load } from './wasm.js';

export { PARAMS } from './params.js';
export { messageFromText, verifierCalldata } from './encoding.js';
export { VERIFIER_ABI, VERIFIER_ADDRESSES } from './verifier.js';
export { ACCOUNT_ADDRESSES, ACCOUNT_GAS, ACCOUNT_V2, ACCOUNT_V2_GAS, ENTRYPOINT_V07, actorId, k1Row, leanSphincsRow, userOpMessage, v2Message, v2Signature, type ActorRow } from './account.js';

export type { Key } from './key.js';
/** The sphincs-160 set upstream adopted in PR #90 (6,772-byte signatures), the one EIP-8141 specifies. Audit not finished; the default set stays the default. */
export * as sphincs160 from './sphincs160.js';

/** Makes a Standard-profile key (≤ 340,000 signing requests) from a 32-byte seed, or a fresh random one. */
export async function generateKey(seed?: Uint8Array): Promise<Key> {
  const s = seedFrom(seed, PARAMS.seedBytes);
  const { Signer } = await load();
  return wrapKey(new Signer(s), s, PARAMS.messageBytes);
}

/** Whether `signature` is valid for `message` under `publicKey`. Malformed input is simply invalid. */
export async function verify(publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array): Promise<boolean> {
  if (![publicKey, message, signature].every((x) => x instanceof Uint8Array)) return false;
  return (await load()).verify(publicKey, message, signature);
}
