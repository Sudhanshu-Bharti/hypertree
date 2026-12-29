# @hypertree/core

leanSPHINCS post-quantum signatures for JavaScript, following [ethereum/lean-sphincs](https://github.com/ethereum/lean-sphincs) at commit `1758c48`: 5,646-byte signatures, 36-byte public keys, up to 340,000 signing requests per key (repeated and failed ones count too). This is the set EIP-8141 specifies and the audit covers. Upstream's `main` moved to sphincs-160 on 14 December 2026 (6,772-byte signatures, 40-byte keys and messages, 130,687 requests per key); it is here too, unaudited, as `sphincs160`.

The scheme is under upstream audit. Use it on testnets, not for funds.

```sh
npx jsr add @hypertree/core
```

```ts
import { generateKey, messageFromText, verify, verifierCalldata, VERIFIER_ADDRESSES } from '@hypertree/core';

const key = await generateKey();          // or generateKey(seed32)
const message = messageFromText('gm');    // 36 bytes
const signature = key.sign(message);      // 5,646 bytes

await verify(key.publicKey, message, signature); // true

// calldata for the audited on-chain verifier (Sepolia, Base Sepolia, OP Sepolia, Arbitrum Sepolia)
const data = verifierCalldata(key.publicKey, message, signature);
const to = VERIFIER_ADDRESSES[11155111];

key.free();                               // zeroes the seed, frees WASM memory
```

Signing is the [`leansphincs`](https://github.com/symbolicsoft/leansphincs-rs) Rust crate compiled to WebAssembly, 0.1.0 for the default set and 0.2.0 for sphincs-160 (about 83 KB for both). Runs in browsers and Node 22.

`messageFromText(text)` is this project's rule, not a standard: `SHAKE256("quantum-sign:v1:" || utf8(text), 36)`.

For native EIP-8141 proof frames, see the repository's
[version-pinned encoding example and public devnet regression vector](https://github.com/Sudhanshu-Bharti/hypertree/tree/main/packages/core/examples).
Native proof data differs from `verifierCalldata()`; the example also distinguishes
the pinned 17 December 2026 draft's claim encoding from the older Hegotá devnet
transaction format. It does not implement the later sphincs-160 native profile.

Source, tests, the verifier's audit provenance and a live playground: [github.com/Sudhanshu-Bharti/hypertree](https://github.com/Sudhanshu-Bharti/hypertree).

MIT or Apache-2.0, at your option.

### sphincs-160 (upstream's new set, audit not finished)

```ts
import { sphincs160 } from '@hypertree/core';

const key = await sphincs160.generateKey();          // 40-byte public key
const message = sphincs160.messageFromText('gm');      // SHAKE256("hypertree:160:v1:" || text, 40)
const signature = key.sign(message);                   // 6,772 bytes
await sphincs160.verify(key.publicKey, message, signature); // true
```

`sphincs160.PARAMS` has its sizes and limit. Keys and signatures of the two sets never verify under each other.
