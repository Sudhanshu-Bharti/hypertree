# quantum-sign

leanSPHINCS signatures for JavaScript, a verifier on Ethereum and rollup testnets, and a playground that runs both in your browser.

> leanSPHINCS · ethereum/lean-sphincs @ 1758c48 · 5,646 B signatures · 36 B keys · under upstream audit · testnet only

leanSPHINCS is a hash-based signature scheme proposed for Ethereum's post-quantum roadmap. This repo follows the parameter set in [ethereum/lean-sphincs](https://github.com/ethereum/lean-sphincs) at commit [`1758c48`](https://github.com/ethereum/lean-sphincs/tree/1758c48e152ca22317b8e680242301505db44a19):

| | |
|---|---|
| Signature | 5,646 bytes |
| Public key | 36 bytes |
| Message | 36 bytes |
| Secret seed | 32 bytes |
| Signatures per key | 340,000 (Standard profile) |
| Verifier execution | about 81,800 gas (upstream's bound: 82,988) |
| Ethereum transaction carrying one signature | about 250,000 gas |

The scheme is under upstream audit. Use it on testnets, not for funds.

## `@quantum-sign/core`

```sh
npm i @quantum-sign/core
```

```ts
import { generateKey, messageFromText, verify } from '@quantum-sign/core';

const key = await generateKey();          // or generateKey(seed32)
const message = messageFromText('gm');    // 36 bytes
const signature = key.sign(message);      // 5,646 bytes

await verify(key.publicKey, message, signature); // true
key.free();                               // zeroes the seed, frees WASM memory
```

Signing runs the [`leansphincs`](https://github.com/symbolicsoft/leansphincs-rs) Rust crate compiled to WebAssembly (about 51 KB). Works in browsers and Node 22.

`messageFromText(text)` is this project's rule, not a standard: `SHAKE256("quantum-sign:v1:" || utf8(text), 36)`.

### Checking a signature on chain

```ts
import { createPublicClient, http } from 'viem';
import { sepolia } from 'viem/chains';
import { verifierCalldata, VERIFIER_ADDRESSES } from '@quantum-sign/core';

const client = createPublicClient({ chain: sepolia, transport: http() });
const { data } = await client.call({
  to: VERIFIER_ADDRESSES[sepolia.id]!,
  data: verifierCalldata(key.publicKey, message, signature),
});
// data ends in 01 when the signature is valid
```

## The verifier

`0xd89b7F9725fB8404b9125a89e54ED9B5D9de987c` on four testnets, the same address on each through the CREATE2 deployer at `0x4e59b448…4956C` with salt 0:

| Network | Chain id | `deploy.mjs` name |
|---|---|---|
| Sepolia | 11155111 | `sepolia` |
| Base Sepolia | 84532 | `base-sepolia` |
| OP Sepolia | 11155420 | `op-sepolia` |
| Arbitrum Sepolia | 421614 | `arbitrum-sepolia` |

The deployed runtime is byte-for-byte the artifact that [lfglabs-dev/lean-sphincs-audit](https://github.com/lfglabs-dev/lean-sphincs-audit) formally verifies against the Lean spec. `scripts/verifier/build.mjs` rebuilds it from source (solc 0.8.33, via-IR, 1,000,000 runs, cancun) and refuses to continue on any difference. Provenance is in [`contracts/audited/SOURCES.md`](contracts/audited/SOURCES.md).

Each deployment is verified on [Sourcify](https://repo.sourcify.dev/11155111/0xd89b7F9725fB8404b9125a89e54ED9B5D9de987c) as an exact match, runtime and creation bytecode, metadata included.

```sh
node scripts/verifier/deploy.mjs base-sepolia            # dry run: reports whether the verifier is there
node scripts/verifier/sourcify.mjs 84532 <deploy tx hash>  # submits the audited source to Sourcify
```

### What a check costs

The check itself runs about 81,800 gas. A transaction also pays for its calldata, and a signature's 5,860 bytes of calldata put it on [EIP-7623](https://eips.ethereum.org/EIPS/eip-7623)'s floor: about 250,000 gas on Ethereum whatever the verifier does (253,575 measured on mainnet for one signature). Sepolia already runs a later fork with a higher calldata floor: the same check costs 394,303 gas there. Rollups charge for those bytes at a fraction of Ethereum's price, so the same check costs one to two orders of magnitude less there. The playground prices one check live on Ethereum, Base, OP Mainnet and Arbitrum One, counting rollups at the same gas plus their own data fee.

## What is tested

- Signatures match upstream's Python reference signer byte for byte (`vectors/`).
- Signatures pass upstream's Solidity verifier and the audited bytecode in an in-process EVM, within the gas bound.
- The audited bytecode rebuilds from source exactly, and its CREATE2 address matches the one the package exports.
- The playground signs, checks locally, and reports an unreachable RPC without losing the local result (Playwright).
- The playground prices a check from each network's own fee contract, and a network that cannot be reached says so while the rest still price (Playwright, mocked RPCs).

## Status, plainly

- EIP-8141 (Frames) still names an older 7,740-byte leanSPHINCS set. Which set Ethereum ships is open.
- No key is stored. The playground holds keys in a Web Worker's memory for the life of the tab.

## Develop

Needs Node 22, pnpm 11, Rust with the `wasm32-unknown-unknown` target.

```sh
pnpm install
pnpm build:wasm
pnpm --filter @quantum-sign/core build
pnpm test
pnpm --filter @quantum-sign/site dev
```

## Licence

MIT or Apache-2.0, at your option. `contracts/` and `vectors/sphincs.py` are from ethereum/lean-sphincs under its MIT licence.
