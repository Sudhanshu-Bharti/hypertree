import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { concatHex, hexToBytes, keccak256, toHex, toRlp, type Hex } from 'viem';
import { generateKey, PARAMS, verifierCalldata, verify } from '../src/index.js';
import { frameMessage, frameProofData } from '../examples/eip8141.js';

interface HistoricalFrame {
  mode: Hex; flags: Hex; target: Hex | null; gasLimit: Hex; stateGasLimit: Hex; value: Hex; data: Hex;
}
interface HistoricalTransaction {
  chainId: Hex; nonceKeys: Hex[]; nonce: Hex; sender: Hex; frames: HistoricalFrame[];
  maxFee: Hex; maxPriorityFeePerGas: Hex; hash: Hex;
}
const historical: HistoricalTransaction = JSON.parse(readFileSync(
  new URL('../../../vectors/hegota-devnet-0-frame.json', import.meta.url), 'utf8',
));
const quantity = (n: Hex): Hex => BigInt(n) === 0n ? '0x' : toHex(BigInt(n));

// Deliberately historical: hegota-devnet-0's 64-byte hashed-key claim, NOT the
// length-prefixed raw-key claim in the pinned 17 December draft. No generic transaction API.
function historicalSignatureHash(tx: HistoricalTransaction): Hex {
  return keccak256(concatHex(['0x06', toRlp([
    quantity(tx.chainId), tx.nonceKeys, quantity(tx.nonce), tx.sender,
    tx.frames.map((f) => [
      quantity(f.mode), quantity(f.flags), f.target ?? '0x',
      [quantity(f.gasLimit), quantity(f.stateGasLimit)], quantity(f.value),
      BigInt(f.mode) === 3n
        ? [f.data.slice(0, 130) as Hex, quantity(toHex((f.data.length - 130) / 2))]
        : f.data,
    ]),
    [quantity(tx.maxFee), quantity(tx.maxPriorityFeePerGas)], [],
  ])]));
}

function historicalTransactionHash(tx: HistoricalTransaction): Hex {
  const digests = tx.frames.filter((f) => BigInt(f.mode) === 3n)
    .map((f) => keccak256(`0x${f.data.slice(130)}`));
  return keccak256(concatHex(['0x06', toRlp([
    historicalSignatureHash(tx), keccak256(concatHex(digests)),
  ])]));
}

test('published hegota-devnet-0 transaction reproduces its ID and verifies with the default WASM profile', async () => {
  expect(historicalTransactionHash(historical)).toBe(historical.hash);
  const proof = hexToBytes(historical.frames[0].data);
  expect(proof.length).toBe(5746);
  expect(historical.frames[0].target).toBe('0x00000000000000000000000000000000000081a3');
  const publicKey = proof.slice(64, 100);
  const signature = proof.slice(100);
  expect(toHex(proof.slice(0, 32))).toBe(keccak256(publicKey));
  expect(proof.slice(32, 64)).toEqual(new Uint8Array(32));
  const message = frameMessage(hexToBytes(historicalSignatureHash(historical)));
  expect(await verify(publicKey, message, signature)).toBe(true);
  // Signing the literal sentinel is wrong, as is using the identifying tx hash.
  expect(await verify(publicKey, new Uint8Array(36), signature)).toBe(false);
  expect(await verify(publicKey, frameMessage(hexToBytes(historical.hash)), signature)).toBe(false);
  const tampered = signature.slice();
  tampered[900] ^= 1;
  expect(await verify(publicKey, message, tampered)).toBe(false);
});

test('historical signing preimage binds nonce, fees, frame value and elided proof length', async () => {
  const data = hexToBytes(historical.frames[0].data);
  for (const change of [
    (tx: HistoricalTransaction) => { tx.nonce = toHex(BigInt(tx.nonce) + 1n); },
    (tx: HistoricalTransaction) => { tx.maxFee = toHex(BigInt(tx.maxFee) + 1n); },
    (tx: HistoricalTransaction) => { tx.frames[2].value = '0x1'; },
    (tx: HistoricalTransaction) => { tx.frames[0].data = `${tx.frames[0].data}00`; },
  ]) {
    const tx = structuredClone(historical);
    change(tx);
    const digest = historicalSignatureHash(tx);
    expect(digest).not.toBe(historicalSignatureHash(historical));
    expect(await verify(data.slice(64, 100), frameMessage(hexToBytes(digest)), data.slice(100))).toBe(false);
  }
  const tx = structuredClone(historical);
  tx.frames[0].data = concatHex([tx.frames[0].data.slice(0, -2) as Hex, '0x00']);
  expect(historicalSignatureHash(tx)).toBe(historicalSignatureHash(historical));
  expect(historicalTransactionHash(tx)).not.toBe(historical.hash);
});

test('pinned-draft example encodes the raw key and length prefix, without Solidity ABI padding', async () => {
  expect([PARAMS.publicKeyBytes, PARAMS.messageBytes, PARAMS.signatureBytes]).toEqual([36, 36, 5646]);
  const key = await generateKey(new Uint8Array(32).fill(29));
  try {
    // Encoding example only: no claim of a corresponding executable transaction.
    const digest = hexToBytes(keccak256(new TextEncoder().encode('offline frame example')));
    const message = frameMessage(digest);
    expect(message.slice(0, 32)).toEqual(digest);
    expect(message.slice(32)).toEqual(new Uint8Array(4));
    const signature = key.sign(message);
    const data = frameProofData(key.publicKey, signature);
    expect(data.length).toBe(5716);
    expect(data.slice(0, 2)).toEqual(new Uint8Array([36, 32]));
    expect(data.slice(2, 38)).toEqual(key.publicKey);
    expect(data.slice(38, 70)).toEqual(new Uint8Array(32));
    expect(data.slice(70)).toEqual(signature);
    expect(await verify(data.slice(2, 38), message, data.slice(70))).toBe(true);
    const calldata = verifierCalldata(key.publicKey, message, signature);
    expect(hexToBytes(calldata).length).toBe(5860);
    expect(toHex(data)).not.toBe(calldata);
    // Returned buffers own their bytes; later caller edits cannot alter the proof.
    const original = data.slice();
    key.publicKey.fill(0);
    signature.fill(0);
    expect(data).toEqual(original);
  } finally {
    key.free();
  }
});

test('example rejects malformed lengths and the distinct sphincs160 profile', () => {
  for (const length of [0, 31, 33, 36, 40]) {
    expect(() => frameMessage(new Uint8Array(length))).toThrow(RangeError);
  }
  const pk = new Uint8Array(36).fill(1), sig = new Uint8Array(5646);
  for (const length of [0, 32, 35, 37, 40]) {
    expect(() => frameProofData(new Uint8Array(length).fill(1), sig)).toThrow(RangeError);
  }
  for (const length of [0, 5645, 5647, 6772]) {
    expect(() => frameProofData(pk, new Uint8Array(length))).toThrow(RangeError);
  }
  expect(() => frameProofData(new Uint8Array(36), sig)).toThrow(/all zero/);
  expect(() => frameMessage('00'.repeat(32) as unknown as Uint8Array)).toThrow(TypeError);
  expect(() => frameProofData(pk, null as unknown as Uint8Array)).toThrow(TypeError);
});
