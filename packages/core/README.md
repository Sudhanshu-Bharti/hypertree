# @quantum-sign/core

leanSPHINCS post-quantum signatures for JavaScript, following [ethereum/lean-sphincs](https://github.com/ethereum/lean-sphincs) at commit `1758c48`: 5,646-byte signatures, 36-byte public keys, up to 340,000 signing requests per key (repeated and failed ones count too). Upstream's specification is unchanged from that commit through its `main` of 13 December 2026, and EIP-8141 now specifies the same set.

The scheme is under upstream audit. Use it on testnets, not for funds.

```sh
npm i @quantum-sign/core
```

```ts
import { generateKey, messageFromText, verify, verifierCalldata, VERIFIER_ADDRESSES } from '@quantum-sign/core';

const key = await generateKey();          // or generateKey(seed32)
const message = messageFromText('gm');    // 36 bytes
const signature = key.sign(message);      // 5,646 bytes

await verify(key.publicKey, message, signature); // true

// calldata for the audited on-chain verifier (Sepolia, Base Sepolia, OP Sepolia, Arbitrum Sepolia)
const data = verifierCalldata(key.publicKey, message, signature);
const to = VERIFIER_ADDRESSES[11155111];

key.free();                               // zeroes the seed, frees WASM memory
```

Signing is the [`leansphincs`](https://github.com/symbolicsoft/leansphincs-rs) Rust crate compiled to WebAssembly (about 51 KB). Runs in browsers and Node 22.

`messageFromText(text)` is this project's rule, not a standard: `SHAKE256("quantum-sign:v1:" || utf8(text), 36)`.

Source, tests, the verifier's audit provenance and a live playground: [github.com/Sudhanshu-Bharti/quantum-sign](https://github.com/Sudhanshu-Bharti/quantum-sign).

MIT or Apache-2.0, at your option.
