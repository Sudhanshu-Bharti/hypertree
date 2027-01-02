# Hypertree

leanSPHINCS signatures for JavaScript, a verifier on Ethereum and rollup testnets, and a playground that runs both in your browser: **[hypertree.pages.dev](https://hypertree.pages.dev)**.

> leanSPHINCS · ethereum/lean-sphincs @ 1758c48 · 5,646 B signatures · 36 B keys · under upstream audit · testnet only

leanSPHINCS is a hash-based signature scheme proposed for Ethereum's post-quantum roadmap. This repo follows the parameter set in [ethereum/lean-sphincs](https://github.com/ethereum/lean-sphincs) at commit [`1758c48`](https://github.com/ethereum/lean-sphincs/tree/1758c48e152ca22317b8e680242301505db44a19). That set is the one [lean-sphincs-audit](https://github.com/lfglabs-dev/lean-sphincs-audit) formally verifies and the one the contracts here accept. On 14 December upstream's `main` moved to a larger set, sphincs-160 ([PR #90](https://github.com/ethereum/lean-sphincs/pull/90)), and on 20 December EIP-8141 followed it; the package offers it too, as `sphincs160`. The default set:

| | |
|---|---|
| Signature | 5,646 bytes |
| Public key | 36 bytes |
| Message | 36 bytes |
| Secret seed | 32 bytes |
| Signing requests per key | 340,000 (Standard profile): every request counts, repeated or failed ones too, and nothing enforces it for you |
| Verifier execution | about 81,800 gas; at most 82,988 for a valid signature |
| Ethereum transaction carrying one signature | about 250,000 gas |

The scheme is under upstream audit. Use it on testnets, not for funds.

## `@hypertree/core`

```sh
npm i @hypertree/core
```

It is on [npm](https://www.npmjs.com/package/@hypertree/core) and on [JSR](https://jsr.io/@hypertree/core) (`npx jsr add @hypertree/core`). Each [GitHub release](https://github.com/Sudhanshu-Bharti/hypertree/releases) carries the same tarball as npm.

```ts
import { generateKey, messageFromText, verify } from '@hypertree/core';

const key = await generateKey();          // or generateKey(seed32)
const message = messageFromText('gm');    // 36 bytes
const signature = key.sign(message);      // 5,646 bytes

await verify(key.publicKey, message, signature); // true
key.free();                               // zeroes the seed, frees WASM memory
```

Signing runs the [`leansphincs`](https://github.com/symbolicsoft/leansphincs-rs) Rust crate compiled to WebAssembly, 0.1.0 for the default set and 0.2.0 for sphincs-160 (about 83 KB). Works in browsers and Node 22.

`messageFromText(text)` is this project's rule, not a standard: `SHAKE256("quantum-sign:v1:" || utf8(text), 36)`.

### sphincs-160 (upstream's new set, audit not finished)

```ts
import { sphincs160 } from '@hypertree/core';

const key = await sphincs160.generateKey();          // 40-byte public key
const message = sphincs160.messageFromText('gm');      // SHAKE256("hypertree:160:v1:" || text, 40)
const signature = key.sign(message);                   // 6,772 bytes
await sphincs160.verify(key.publicKey, message, signature); // true
```

`sphincs160.PARAMS` has its sizes and limit. Keys and signatures of the two sets never verify under each other.

### Checking a signature on chain

```ts
import { createPublicClient, http } from 'viem';
import { sepolia } from 'viem/chains';
import { verifierCalldata, VERIFIER_ADDRESSES } from '@hypertree/core';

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

## Post-quantum account

[`contracts/account/QsAccount.sol`](contracts/account/QsAccount.sol) is an ERC-4337 v0.7 account whose only owner is a leanSPHINCS public key. `validateUserOp` passes the signature to the verifier above and moves nothing unless it checks out. A wrong or wrong-length signature returns "invalid" without reverting, so a bundler can simulate an operation with a stub signature. A stub stops the verifier at its first failed check, though, so the bundler's validation estimate comes out too low: pin `ACCOUNT_GAS` instead, the measured limit with over 35% to spare (150,000 gas, or 800,000 when the operation also deploys the account). The key's two halves are immutables, so validation reads no storage.

What the key signs is 36 bytes: the EntryPoint's `userOpHash`, then the tag `QSA1`.

```ts
import { userOpMessage } from '@hypertree/core';

const signature = key.sign(userOpMessage(userOpHash)); // 5,646 bytes, goes in userOp.signature
```

| Contract | Address, the same on all four testnets |
|---|---|
| `QsAccountFactory` | `0xfB0630870D8b63aFCf2AcBa5f82415eF27314F69` |
| `QsDemoToken` (qDEMO) | `0x890b10C91Ef7c4c258905F4EDfdC55ccFCEeC8d1` |

Both come from the CREATE2 deployer with salt 0, deployed on Sepolia, Base Sepolia, OP Sepolia and Arbitrum Sepolia, each an exact match on Sourcify. The factory's `getAddress(P, root)` gives a key's account address before it exists; the first operation deploys it. qDEMO is a test token with no value: anyone can mint up to 100 per call.

```sh
node scripts/account/deploy.mjs base-sepolia                       # dry run: what would deploy, and where
node scripts/verifier/sourcify.mjs 84532 <deploy tx> --contract factory
```

Measured against EntryPoint v0.7 in an in-process EVM: the first operation, which deploys the account, mints and transfers qDEMO, uses 764,472 gas; a later one uses 147,644, both before calldata. The 5,646-byte signature adds its calldata cost on top, which is why the account belongs on a rollup.

Live on Base Sepolia through Pimlico, the whole bundle transaction including the signature's calldata: a first send that deploys the account used 786,836 gas ([tx](https://sepolia.basescan.org/tx/0x8c1d184335f2a847e474c89924242b9c4180381cfb904d56d676bbcb5115800b)), and a second from the same account 313,004 ([tx](https://sepolia.basescan.org/tx/0xd0ab1502aaf75248e928f3e8aeeaa27e1f0250ea08fdbbf410bfa19a4037370f)).

The playground sends from the visitor's own account on Base Sepolia through [Pimlico](https://pimlico.io), whose paymaster pays the gas. Put the key in `apps/site/.env.local`:

```sh
VITE_PIMLICO_API_KEY=...    # without it the playground shows the account address and sending is off
VITE_PIMLICO_POLICY_ID=...  # optional: a Pimlico sponsorship policy
```

### Account v2

[`contracts/account/QsAccountV2.sol`](contracts/account/QsAccountV2.sol) keeps keys in rows rather than immutables, laid out as [PACE](https://github.com/ethlabs-org/portable-account-core-interface) (`IAccountActors`, its storage slot and its signature format), behind an ERC-1967 proxy.

- **Rows.** Each row is an authenticator and a scope. [`LeanSphincsAuthenticator`](contracts/account/LeanSphincsAuthenticator.sol) checks leanSPHINCS keys (id `keccak256(pk)`); scope 0 is an admin that can sign operations. `setActors`, called by the account itself, adds and removes rows, so a key can be rotated; the last admin can't be removed.
- **Signing.** `userOp.signature` is the authenticator's address, the 36-byte public key and the 5,646-byte signature, 5,702 bytes in all. The key signs the `userOpHash` followed by four zero bytes, the message PACE fixes for leanSPHINCS.
- **Limit.** The account counts leanSPHINCS signatures and refuses any past 340,000, the scheme's limit per key. Rotate before then.
- **Recovery.** An optional ECDSA address in scope 1 can start a recovery that names a new admin key; it takes effect after 3 days, and any admin can cancel it in between, or remove the recovery row, which stops it too.
- **EIP-1271.** `isValidSignature` accepts an admin's signature over `replaySafeHash(hash)`, which binds the chain and the account.
- **Upgrades.** `migrate`, called by the account itself, moves it to a new implementation, so a change of parameter set doesn't strand an account.

```ts
import { leanSphincsRow, v2Message, v2Signature, ACCOUNT_V2_GAS } from '@hypertree/core';

const rows = [leanSphincsRow(publicKey)];                          // createAccount(rows, salt)
const signature = v2Signature(publicKey, key.sign(v2Message(userOpHash)));
```

Pin `ACCOUNT_V2_GAS` for verification (150,000, or 500,000 when the operation deploys the account). Measured through EntryPoint v0.7 in an in-process EVM, validation used 100,243 to 100,726 gas, and 370,946 with the deploy.

| Contract | Address, the same on all four testnets |
|---|---|
| `LeanSphincsAuthenticator` | `0x81b50A6597Cf8a8A26baF9c6ac68Ac4dc12A0637` |
| `QsAccountV2` (implementation) | `0xFe8bEA1dAbFD3AeeE84D8f75676aE74AF9Cb991d` |
| `QsAccountV2Factory` | `0x6428E047b1856A9F74b30E44534a9bb6a59BFc38` |

Deployed on Sepolia, Base Sepolia, OP Sepolia and Arbitrum Sepolia, each an exact match on Sourcify. v1 stays deployed and works as before.

The playground can keep a key on the device: it encrypts the seed with AES-GCM under a key derived from a passkey's PRF output and stores only the ciphertext. Unlocking needs the same passkey. A passkey without PRF support saves nothing.

## What is tested

- Signatures match upstream's Python reference signer byte for byte (`vectors/`).
- Signatures pass upstream's Solidity verifier and the audited bytecode in an in-process EVM, within the gas bound.
- The audited bytecode rebuilds from source exactly, and its CREATE2 address matches the one the package exports.
- The playground signs, checks locally, and reports an unreachable RPC without losing the local result (Playwright).
- The playground prices a check from each network's own fee contract, and a network that cannot be reached says so while the rest still price (Playwright, mocked RPCs).
- The account accepts only its key's signature through the real EntryPoint v0.7 bytecode (`handleOps`, in-process EVM): a tampered signature fails with AA24, a good one deploys the account and moves qDEMO.
- Account v2 through the EntryPoint: a malformed signature fails with AA24, rows rotate, the last admin stays, EIP-1271 takes only the replay-safe hash, recovery waits 3 days and can be cancelled, signature 340,001 is refused, `migrate` upgrades, and the PACE storage layout and interface id match.
- The passkey vault saves, survives a reload and unlocks; a tampered record, Forget and a passkey without PRF are each handled (Playwright, virtual authenticator).
- The playground's operation is signed over its own `userOpHash` on Base Sepolia, a second send skips deployment, and refusals, bundler errors and an unreachable Pimlico are each shown (Playwright, mocked Pimlico).

## Status, plainly

- EIP-8141 (Frames) specifies sphincs-160, not the default set, since 20 December 2026 ([#12932](https://github.com/ethereum/EIPs/pull/12932)): 40-byte keys and messages, 6,772-byte signatures, `ethereum/lean-sphincs` at `27c690a`. It is a draft, so which set Ethereum ships is still open.
- Upstream's `main` moved to sphincs-160 on 14 December 2026 ([PR #90](https://github.com/ethereum/lean-sphincs/pull/90), `b8baf1b`): 20-byte hashes, 159-bit security, 6,772-byte signatures, 40-byte keys and messages, and 130,687 signing requests per key. `sphincs160` in the package follows `27c690a` and matches upstream's own signer byte for byte. Upstream's audit scope now describes this set, but the audit is not finished, no verifier for it is deployed here, and the accounts don't accept its keys yet. The default stays the old set because the deployed verifier and accounts accept only that one.
- Upstream replaced its Solidity verifier with one in Geas assembly on 17 December ([#120](https://github.com/ethereum/lean-sphincs/pull/120)). It measures 80,783 to 80,861 gas for a valid sphincs-160 signature and reverts on any calldata that is not the exact 7,108-byte ABI encoding.
- The deployed verifier is upstream's code at `1758c48`, the bytecode `lean-sphincs-audit` formally verifies. Before moving to sphincs-160, upstream made it reject a bad digit sum before its hash chains ([#67](https://github.com/ethereum/lean-sphincs/pull/67)), so no input costs more than 82,952 gas. Which signatures pass is unchanged. On the deployed code, a crafted invalid signature can cost more than 82,988 to reject (93,864 in upstream's test); only its sender pays for that.
- The playground holds keys in a Web Worker's memory for the life of the tab, unless you keep one on the device, encrypted with your passkey. Nothing is sent.

## Develop

Needs Node 22, pnpm 11, Rust with the `wasm32-unknown-unknown` target.

```sh
pnpm install
pnpm build:wasm
pnpm --filter @hypertree/core build
pnpm test
pnpm --filter @hypertree/site dev
```

## Licence

MIT or Apache-2.0, at your option. `contracts/` and `vectors/sphincs.py` are from ethereum/lean-sphincs under its MIT licence.
