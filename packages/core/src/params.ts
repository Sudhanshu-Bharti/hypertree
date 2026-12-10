/** The parameter set this package implements, pinned to one upstream commit. Upstream is under audit and may change. */
export const PARAMS = {
  scheme: 'leanSPHINCS',
  upstream: 'ethereum/lean-sphincs',
  commit: '1758c48e152ca22317b8e680242301505db44a19',
  seedBytes: 32,
  publicKeyBytes: 36,
  messageBytes: 36,
  signatureBytes: 5646,
  /** Standard profile. Stateless: nothing counts for you, so stay under this per key. */
  signatureLimit: 340_000,
  /** Worst-case execution gas of the EVM verifier, warm call (+2,500 cold). */
  verifyGasMax: 82_988,
} as const;
