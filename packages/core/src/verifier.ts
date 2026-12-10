/** ABI of the leanSPHINCS EVM verifier (ethereum/lean-sphincs evm/src/LeanSphincs.sol). */
export const VERIFIER_ABI = [
  {
    type: 'function',
    name: 'verify',
    stateMutability: 'pure',
    inputs: [
      { name: 'P', type: 'bytes32' },
      { name: 'root', type: 'bytes32' },
      { name: 'm0', type: 'bytes32' },
      { name: 'm1', type: 'bytes32' },
      { name: 'sig', type: 'bytes' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
] as const;

/** The audited verifier's CREATE2 address per chain (Sepolia 11155111, Hoodi 560048). */
export const VERIFIER_ADDRESSES: Partial<Record<11155111 | 560048, `0x${string}`>> = {
  11155111: '0xd89b7F9725fB8404b9125a89e54ED9B5D9de987c',
  560048: '0xd89b7F9725fB8404b9125a89e54ED9B5D9de987c',
};
