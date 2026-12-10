import { createPublicClient, http } from 'viem';
import { hoodi, sepolia } from 'viem/chains';
import { VERIFIER_ADDRESSES } from '@quantum-sign/core';

export const NETWORKS = {
  11155111: { name: 'Sepolia', chain: sepolia, rpc: 'https://ethereum-sepolia-rpc.publicnode.com', explorer: 'https://sepolia.etherscan.io' },
  560048: { name: 'Hoodi', chain: hoodi, rpc: 'https://ethereum-hoodi-rpc.publicnode.com', explorer: 'https://hoodi.etherscan.io' },
} as const;
export type ChainId = keyof typeof NETWORKS;

export type OnchainResult = 'valid' | 'invalid' | 'not-deployed' | 'unreachable';

/** Asks the deployed verifier through a read-only eth_call: no wallet, no gas. Never throws. */
export async function onchainVerify(chainId: ChainId, calldata: `0x${string}`, { timeoutMs = 10_000 } = {}): Promise<OnchainResult> {
  const net = NETWORKS[chainId];
  const to = VERIFIER_ADDRESSES[chainId];
  if (!to) return 'not-deployed';
  const client = createPublicClient({ chain: net.chain, transport: http(net.rpc, { timeout: timeoutMs, retryCount: 0 }) });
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
