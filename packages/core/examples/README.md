# Historical EIP-8141 leanSPHINCS interoperability

The [offline example](./eip8141.ts) is pinned to
[EIP-8141 revision 17e5043 (17 December 2026)](https://github.com/ethereum/EIPs/blob/17e50434e1fa956e166e6904da52d7d704b8ed87/EIPS/eip-8141.md#protocol-verifiers).
It uses the default 36-byte public key / 5,646-byte signature profile. It does not
support `sphincs160`, send transactions, or construct the canonical signing hash.
The later EIP-8141 profile uses sphincs-160; this historical helper deliberately
rejects that profile and does not claim compatibility with the latest draft or
its target-network rules.

```ts
import { generateKey, verify } from '../src/index.js';
import { frameMessage, frameProofData } from './eip8141.js';

// signatureHash32 comes from the complete, reviewed transaction, with every
// PROOF's data replaced by [encodedClaim, proofLength] before hashing.
// Include the final proof length before computing this hash.
async function encodeProof(signatureHash32: Uint8Array) {
  const key = await generateKey(); // testnets only; respect the per-key signing limit
  try {
    const message = frameMessage(signatureHash32);
    const signature = key.sign(message);
    if (!await verify(key.publicKey, message, signature)) throw new Error('invalid signature');
    return frameProofData(key.publicKey, signature);
  } finally {
    key.free();
  }
}
```

The result is 5,716 bytes: `0x24 || 0x20 || publicKey36 || zero32 || signature5646`.
The all-zero message field asks the protocol to substitute the canonical 32-byte
signature hash; the signer signs that hash followed by four zero bytes, **not**
36 zero bytes. The provisional native verifier target is `address(0x81a3)` in a
`PROOF` frame (`mode=3`, zero flags/value/state limit).

`verifierCalldata()` instead ABI-encodes a call to the deployed Solidity verifier.
Neither it nor `messageFromText()` produces native proof-frame input.
The draft can change; verify the target network's implemented revision before use.

## Historical devnet vector

[`vectors/hegota-devnet-0-frame.json`](../../../vectors/hegota-devnet-0-frame.json)
contains public transaction fields fetched on 17 December 2026 from
`https://rpc.hegota-devnet-0.ethpandaops.io` using `eth_getTransactionByHash` for
[`0x07bca45e7307f34a83d773454dc785b63dd924cfd8d74891c34e4300fe92c9da`](https://dora.hegota-devnet-0.ethpandaops.io/tx/0x07bca45e7307f34a83d773454dc785b63dd924cfd8d74891c34e4300fe92c9da).
It is the migrated-EOA spend published by the
[PQ stealth bootstrap proposal's author](https://ethereum-magicians.org/t/pq-stealth-account-bootstrap-spend-a-stealth-address-with-one-frame-transaction-draft-erc/30803).
The JSON contains no seed or private key. Tests do not use an RPC or rebroadcast it.

**This transaction uses an older wire format:**
`keccak256(publicKey)32 || zero32 || publicKey36 || signature5646` (5,746 bytes).
Its elided claim is 64 bytes and its proof is 5,682 bytes, including the public key.
The pinned 17 December draft example above instead puts the raw public key in the claim with
two length bytes: a 70-byte claim and a 5,646-byte proof. Moving the same signature
between these envelopes does not authorize a new transaction: the signing preimage changes.

The regression test independently reconstructs the historical signature hash and
identifying transaction hash, verifies the published signature with the WASM
implementation, and rejects mutations. This establishes signature interoperability
for that vector, not current-draft network inclusion, a counterfactual bootstrap,
gas measurements, or a security audit.

From the repository root, after `pnpm install --frozen-lockfile` and `pnpm build:wasm`:

```sh
pnpm --filter @hypertree/core exec vitest run test/eip8141.test.ts
```
