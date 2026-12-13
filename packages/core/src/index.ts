import { expectBytes } from './encoding.js';
import { PARAMS } from './params.js';
import { load } from './wasm.js';

export { PARAMS } from './params.js';
export { messageFromText, verifierCalldata } from './encoding.js';
export { VERIFIER_ABI, VERIFIER_ADDRESSES } from './verifier.js';
export { ACCOUNT_ADDRESSES, ACCOUNT_GAS, ACCOUNT_V2, ACCOUNT_V2_GAS, ENTRYPOINT_V07, actorId, k1Row, leanSphincsRow, userOpMessage, v2Message, v2Signature, type ActorRow } from './account.js';

export interface Key {
  /** 36 bytes: the 18-byte public seed P, then the 18-byte root. */
  publicKey: Uint8Array;
  /** Signs a 36-byte message (see `messageFromText`). Deterministic. Returns 5,646 bytes. */
  sign(message: Uint8Array): Uint8Array;
  /** A copy of the 32-byte secret seed. Anyone holding it can sign as this key. */
  exportSeed(): Uint8Array;
  /** Zeroes the seed and releases the key's WASM memory; `sign` and `exportSeed` throw afterwards. Safe to call twice. */
  free(): void;
}

/** Makes a Standard-profile key (≤ 340,000 signing requests) from a 32-byte seed, or a fresh random one. */
export async function generateKey(seed?: Uint8Array): Promise<Key> {
  const s = seed === undefined ? crypto.getRandomValues(new Uint8Array(PARAMS.seedBytes)) : expectBytes(seed, PARAMS.seedBytes, 'seed').slice();
  const { Signer } = await load();
  const signer = new Signer(s);
  let freed = false;
  const live = () => {
    if (freed) throw new Error('this key was freed: make a new one');
  };
  return {
    publicKey: signer.publicKey(),
    sign: (message) => (live(), signer.sign(expectBytes(message, PARAMS.messageBytes, 'message'))),
    exportSeed: () => (live(), s.slice()),
    free: () => {
      if (freed) return;
      freed = true;
      s.fill(0);
      signer.free();
    },
  };
}

/** Whether `signature` is valid for `message` under `publicKey`. Malformed input is simply invalid. */
export async function verify(publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array): Promise<boolean> {
  if (![publicKey, message, signature].every((x) => x instanceof Uint8Array)) return false;
  return (await load()).verify(publicKey, message, signature);
}
