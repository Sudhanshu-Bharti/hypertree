// Offline example, not a package export or a transaction builder.
// EIP-8141 @ 17e50434e1fa956e166e6904da52d7d704b8ed87 (2026-12-17).
// This is NOT the older hegota-devnet-0 hashed-key encoding; see README.md here.

function bytes(value: Uint8Array, length: number, name: string): Uint8Array {
  if (!(value instanceof Uint8Array)) throw new TypeError(`${name} must be a Uint8Array`);
  if (value.length !== length) throw new RangeError(`${name} must be ${length} bytes, got ${value.length}`);
  return value;
}

/** Pad the canonical 32-byte signature hash with four trailing zero bytes.
 * Obtain the hash from the complete, reviewed transaction with proofs elided as
 * specified by the pinned draft. Neither the transaction ID nor messageFromText
 * is a substitute. This is not the draft's 40-byte Keccak extension. */
export function frameMessage(signatureHash: Uint8Array): Uint8Array {
  const message = new Uint8Array(36);
  message.set(bytes(signatureHash, 32, 'signatureHash'));
  return message;
}

/** Encode a native leanSPHINCS PROOF frame's data using the zero-msg sentinel.
 * Claim: k=36 || m=32 || publicKey36 || zero32. Proof: signature5646.
 * Only the default profile is supported, not sphincs160. This checks encoding,
 * not signature validity, transaction authorization, or execution success. */
export function frameProofData(publicKey: Uint8Array, signature: Uint8Array): Uint8Array {
  bytes(publicKey, 36, 'publicKey');
  bytes(signature, 5646, 'signature');
  if (!publicKey.some((b) => b !== 0)) throw new RangeError('publicKey must not be all zero');
  const data = new Uint8Array(5716);
  data.set([36, 32]);
  data.set(publicKey, 2);
  // Bytes 38..69 stay zero: the verifier resolves msg to the signature hash.
  data.set(signature, 70);
  return data;
}
