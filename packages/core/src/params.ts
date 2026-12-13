/** The parameter set this package implements, pinned to one upstream commit. Upstream is under audit and may change. */
export const PARAMS = {
  scheme: 'leanSPHINCS',
  upstream: 'ethereum/lean-sphincs',
  commit: '1758c48e152ca22317b8e680242301505db44a19',
  seedBytes: 32,
  publicKeyBytes: 36,
  messageBytes: 36,
  signatureBytes: 5646,
  /** Standard profile, in signing requests per key: repeated and failed requests count too. Stateless: nothing counts
   * for you, so stay under this per key. */
  signatureLimit: 340_000,
  /** Worst-case execution gas of the EVM verifier (upstream's code at `commit`) for a valid signature, warm call (+2,500
   * cold). Rejecting a crafted invalid one can cost more (93,864 in upstream's test); upstream's later verifier caps any
   * input at 82,952. Which signatures pass is the same in both. */
  verifyGasMax: 82_988,
} as const;
