// Test utility: an in-process chain with the audited verifier and the CREATE2 deployer at their real addresses.
import { createEVM } from '@ethereumjs/evm';
import { Common, Hardfork, Mainnet } from '@ethereumjs/common';
import { Account, createAddressFromString, createZeroAddress, setLengthLeft } from '@ethereumjs/util';
import { bytesToHex, concat, hexToBytes, zeroHash, type Hex } from 'viem';

export const CREATE2_DEPLOYER = '0x4e59b44847b379578588920cA78FbF26c0B4956C';
// Runtime of the keyless CREATE2 deployer (input: 32-byte salt || initcode; output: the 20-byte address).
const DEPLOYER_RUNTIME = '0x7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe03601600081602082378035828234f58015156039578182fd5b8082525050506014600cf3';
const VERIFIER = '0xd89b7F9725fB8404b9125a89e54ED9B5D9de987c';
export const EOA = '0x00000000000000000000000000000000000E0A00';

export type Result = { ok: boolean; ret: Hex; gas: bigint; error?: string };

export async function chain() {
  const evm = await createEVM({ common: new Common({ chain: Mainnet, hardfork: Hardfork.Cancun }) });
  const sm = evm.stateManager;
  const at = (a: string) => createAddressFromString(a);
  const putCode = (a: string, code: Uint8Array | Hex) => sm.putCode(at(a), typeof code === 'string' ? hexToBytes(code) : code);
  const { buildAudited } = await import('../../../scripts/verifier/build.mjs');
  await putCode(VERIFIER, buildAudited().runtime);
  await putCode(CREATE2_DEPLOYER, DEPLOYER_RUNTIME);

  let time = 0n; // block.timestamp of every call; warp() moves it forward
  async function call(to: string, data: Hex, { from = EOA, value = 0n } = {}): Promise<Result> {
    const block = { header: { number: 0n, coinbase: createZeroAddress(), timestamp: time, difficulty: 0n, prevRandao: new Uint8Array(32), gasLimit: 0n, slotNumber: 0n, getBlobGasPrice: () => undefined } };
    const r = await evm.runCall({ caller: at(from), to: at(to), data: hexToBytes(data), value, gasLimit: 30_000_000n, skipBalance: true, block });
    const e = r.execResult.exceptionError;
    return { ok: !e, ret: bytesToHex(r.execResult.returnValue), gas: r.execResult.executionGasUsed, error: e?.error };
  }
  return {
    evm,
    call,
    putCode,
    code: async (a: string) => bytesToHex(await sm.getCode(at(a))),
    warp(seconds: bigint) {
      time += seconds;
    },
    storage: async (a: string, slot: Hex) => bytesToHex(setLengthLeft(await sm.getStorage(at(a), hexToBytes(slot)), 32)),
    putStorage: (a: string, slot: Hex, value: Hex) => sm.putStorage(at(a), hexToBytes(slot), hexToBytes(value)),
    /** Runs work, then rolls every state change back: for probing without committing. */
    async trial<T>(work: () => Promise<T>): Promise<T> {
      await sm.checkpoint();
      try {
        return await work();
      } finally {
        await sm.revert();
      }
    },
    balance: async (a: string) => (await sm.getAccount(at(a)))?.balance ?? 0n,
    async fund(a: string, wei: bigint) {
      const acc = (await sm.getAccount(at(a))) ?? new Account();
      acc.balance = wei;
      await sm.putAccount(at(a), acc);
    },
    /** Deploys through the CREATE2 deployer with salt 0, as the deploy scripts do; returns the new address. */
    async create2(initcode: Uint8Array) {
      const r = await call(CREATE2_DEPLOYER, bytesToHex(concat([hexToBytes(zeroHash), initcode])));
      if (!r.ok) throw new Error(`create2 failed: ${r.error}`);
      return r.ret;
    },
  };
}
