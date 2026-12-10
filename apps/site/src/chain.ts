import { createPublicClient, http } from 'viem';
import { VERIFIER_ADDRESSES } from '@quantum-sign/core';

export const NETWORKS = {
  11155111: { name: 'Sepolia', rpc: 'https://ethereum-sepolia-rpc.publicnode.com' },
  560048: { name: 'Hoodi', rpc: 'https://ethereum-hoodi-rpc.publicnode.com' },
  84532: { name: 'Base Sepolia', rpc: 'https://base-sepolia-rpc.publicnode.com' },
  11155420: { name: 'OP Sepolia', rpc: 'https://optimism-sepolia-rpc.publicnode.com' },
  421614: { name: 'Arbitrum Sepolia', rpc: 'https://arbitrum-sepolia-rpc.publicnode.com' },
} as const;
export type ChainId = keyof typeof NETWORKS;

export type OnchainResult = 'valid' | 'invalid' | 'not-deployed' | 'unreachable';

/** Asks the deployed verifier through a read-only eth_call: no wallet, no gas. Never throws. */
export async function onchainVerify(chainId: ChainId, calldata: `0x${string}`, { timeoutMs = 8_000 } = {}): Promise<OnchainResult> {
  const net = NETWORKS[chainId];
  const to = VERIFIER_ADDRESSES[chainId];
  if (!to) return 'not-deployed';
  const client = createPublicClient({ transport: http(net.rpc, { timeout: timeoutMs, retryCount: 0 }) });
  const deadline = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), timeoutMs));
  try {
    const code = await Promise.race([client.getCode({ address: to }), deadline]);
    if (!code || code === '0x') return 'not-deployed';
    const { data } = await Promise.race([client.call({ to, data: calldata }), deadline]);
    return data && BigInt(data) === 1n ? 'valid' : 'invalid';
  } catch {
    return 'unreachable';
  }
}
