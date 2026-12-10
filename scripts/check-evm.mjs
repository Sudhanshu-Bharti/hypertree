// End-to-end check: keys and signatures from our WASM build must verify in ethereum/lean-sphincs' own EVM verifier
// (compiled with its pinned settings: solc 0.8.39, via-IR, optimizer 1e6 runs, Cancun), and tampered ones must not.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createEVM } from '@ethereumjs/evm';
import { Common, Hardfork, Mainnet } from '@ethereumjs/common';
import { keccak_256, shake256 } from '@noble/hashes/sha3.js';
import solc from 'solc';

const { Signer, verify, signatureLimit } = createRequire(import.meta.url)('../pkg-node/quantum_sign_wasm.js');

// shortcut: our own 36-byte message rule (domain-separated SHAKE256); upstream has no text-message encoding yet (issue #63).
const messageOf = (text) => shake256(new TextEncoder().encode(`quantum-sign:v1:${text}`), { dkLen: 36 });

const out = JSON.parse(solc.compile(JSON.stringify({
  language: 'Solidity',
  sources: { 'LeanSphincs.sol': { content: readFileSync(new URL('../contracts/LeanSphincs.sol', import.meta.url), 'utf8') } },
  settings: { viaIR: true, optimizer: { enabled: true, runs: 1_000_000 }, evmVersion: 'cancun',
    outputSelection: { '*': { '*': ['evm.bytecode.object'] } } },
})));
const errors = (out.errors ?? []).filter((e) => e.severity === 'error');
assert.equal(errors.length, 0, errors.map((e) => e.formattedMessage).join('\n'));
const bytecode = Buffer.from(out.contracts['LeanSphincs.sol'].LeanSphincs.evm.bytecode.object, 'hex');

const evm = await createEVM({ common: new Common({ chain: Mainnet, hardfork: Hardfork.Cancun }) });
const deployed = await evm.runCall({ data: bytecode, gasLimit: 30_000_000n });
assert.ifError(deployed.execResult.exceptionError);
const to = deployed.createdAddress;

const word = (bytes) => { const w = new Uint8Array(32); w.set(bytes); return w; }; // left-aligned, as the verifier wants
const uint = (n) => { const w = new Uint8Array(32); new DataView(w.buffer).setUint32(28, n); return w; };
const selector = keccak_256(new TextEncoder().encode('verify(bytes32,bytes32,bytes32,bytes32,bytes)')).slice(0, 4);
// abi.encodeCall(verify, (P, root, m0, m1, sig)): P and root are the 18-byte halves of the key, m1 the last 4 message bytes
const calldata = (pk, m, sig) => Buffer.concat([selector, word(pk.slice(0, 18)), word(pk.slice(18)), m.slice(0, 32),
  word(m.slice(32)), uint(5 * 32), uint(sig.length), sig, new Uint8Array((32 - (sig.length % 32)) % 32)]);
const onchain = async (pk, m, sig) => {
  const r = await evm.runCall({ to, data: calldata(pk, m, sig), gasLimit: 10_000_000n });
  assert.ifError(r.execResult.exceptionError);
  return { ok: r.execResult.returnValue.at(-1) === 1, gas: r.execResult.executionGasUsed };
};

let t = performance.now();
const signer = new Signer(crypto.getRandomValues(new Uint8Array(32)));
const keygenMs = performance.now() - t;
const pk = signer.publicKey();
const m = messageOf('gm from a quantum-safe key');
t = performance.now();
const sig = signer.sign(m);
const signMs = performance.now() - t;

assert.equal(pk.length, 36);
assert.equal(sig.length, 5646);
assert.ok(verify(pk, m, sig), 'WASM verifier rejects a valid signature');
const good = await onchain(pk, m, sig);
assert.ok(good.ok, 'EVM verifier rejects a WASM signature');

for (const pos of [0, 17, 18 * 50, 5645]) { // R, FORS, middle, last byte of the top auth path
  const bad = sig.slice(); bad[pos] ^= 1;
  assert.ok(!verify(pk, m, bad) && !(await onchain(pk, m, bad)).ok, `tampered byte ${pos} accepted`);
}
assert.ok(!(await onchain(pk, messageOf('a different message'), sig)).ok, 'wrong message accepted');

console.log({ wasmKeygenMs: +keygenMs.toFixed(1), wasmSignMs: +signMs.toFixed(1), evmGas: Number(good.gas),
  signatureBytes: sig.length, publicKeyBytes: pk.length, signatureLimit: signatureLimit() });
console.log('ok: WASM signatures verify in the official EVM verifier; tampering is rejected');
