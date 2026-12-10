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

const VERIFIER = '0xd89b7F9725fB8404b9125a89e54ED9B5D9de987c';

/**
 * The audited verifier's CREATE2 address per testnet: the same on all of them.
 * Sepolia 11155111, Hoodi 560048, Base Sepolia 84532, OP Sepolia 11155420, Arbitrum Sepolia 421614.
 */
export const VERIFIER_ADDRESSES: Partial<Record<11155111 | 560048 | 84532 | 11155420 | 421614, `0x${string}`>> = {
  11155111: VERIFIER,
  560048: VERIFIER,
  84532: VERIFIER,
  11155420: VERIFIER,
  421614: VERIFIER,
};
