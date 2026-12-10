// Test utility: compile a verifier and call it in an in-process EVM (no chain, no Foundry).
import { readFileSync } from 'node:fs';
import { createEVM } from '@ethereumjs/evm';
import { Common, Hardfork, Mainnet } from '@ethereumjs/common';
import { hexToBytes } from '@noble/hashes/utils.js';
import solc from 'solc';

export function compile0839(): Uint8Array {
  const out = JSON.parse(
    solc.compile(
      JSON.stringify({
        language: 'Solidity',
        sources: { 'LeanSphincs.sol': { content: readFileSync(new URL('../../../contracts/LeanSphincs.sol', import.meta.url), 'utf8') } },
        settings: {
          viaIR: true,
          optimizer: { enabled: true, runs: 1_000_000 },
          evmVersion: 'cancun',
          outputSelection: { '*': { '*': ['evm.bytecode.object'] } },
        },
      }),
    ),
  );
  const errors = (out.errors ?? []).filter((e: { severity: string }) => e.severity === 'error');
  if (errors.length) throw new Error(errors.map((e: { formattedMessage: string }) => e.formattedMessage).join('\n'));
  return hexToBytes(out.contracts['LeanSphincs.sol'].LeanSphincs.evm.bytecode.object);
}

export async function deployVerifier(initcode: Uint8Array) {
  const evm = await createEVM({ common: new Common({ chain: Mainnet, hardfork: Hardfork.Cancun }) });
  const r = await evm.runCall({ data: initcode, gasLimit: 30_000_000n });
  if (r.execResult.exceptionError) throw r.execResult.exceptionError;
  const to = r.createdAddress!;
  return async (calldata: `0x${string}`) => {
    const res = await evm.runCall({ to, data: hexToBytes(calldata.slice(2)), gasLimit: 10_000_000n });
    if (res.execResult.exceptionError) throw res.execResult.exceptionError;
    return { ok: res.execResult.returnValue.at(-1) === 1, gas: Number(res.execResult.executionGasUsed) };
  };
}
