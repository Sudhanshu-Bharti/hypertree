import { expectBytes } from './encoding.js';

export interface Key {
  /** The public key: P, then the root (36 bytes in the default set, 40 in sphincs-160). */
  publicKey: Uint8Array;
  /** Signs a message of the set's length (see `messageFromText`). Deterministic. */
  sign(message: Uint8Array): Uint8Array;
  /** A copy of the 32-byte secret seed. Anyone holding it can sign as this key. */
  exportSeed(): Uint8Array;
  /** Zeroes the seed and releases the key's WASM memory; `sign` and `exportSeed` throw afterwards. Safe to call twice. */
  free(): void;
}

interface Signer {
  publicKey(): Uint8Array;
  sign(message: Uint8Array): Uint8Array;
  free(): void;
}

/** A 32-byte seed checked and copied, or a fresh random one. */
export const seedFrom = (seed: Uint8Array | undefined, seedBytes: number): Uint8Array =>
  seed === undefined ? crypto.getRandomValues(new Uint8Array(seedBytes)) : expectBytes(seed, seedBytes, 'seed').slice();

/** Wraps a WASM signer that owns `seed`, checking messages are `messageBytes` long. */
export function wrapKey(signer: Signer, seed: Uint8Array, messageBytes: number): Key {
  let freed = false;
  const live = () => {
    if (freed) throw new Error('this key was freed: make a new one');
  };
  return {
    publicKey: signer.publicKey(),
    sign: (message) => (live(), signer.sign(expectBytes(message, messageBytes, 'message'))),
    exportSeed: () => (live(), seed.slice()),
    free: () => {
      if (freed) return;
      freed = true;
      seed.fill(0);
      signer.free();
    },
  };
}
