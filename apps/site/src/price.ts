// What one signature check costs right now, read live from Ethereum mainnet and three rollups. Read-only calls: no
// wallet, nothing sent but the calldata's size or bytes to each network's own fee contract.
import { createPublicClient, http, parseAbi } from 'viem';
import { VERIFIER_ADDRESSES } from '@quantum-sign/core';

// Gas for an Ethereum transaction that carries one signature and checks it, measured against the audited verifier:
// the check runs ~81,800 gas, and EIP-7623's calldata floor for 5,860 bytes sets the total. Rollups run the same EVM,
// so the same gas is assumed for their execution side (an upper bound), plus each one's own L1 data fee.
export const CHECK_GAS = 250_000n;

const ORACLE = '0x420000000000000000000000000000000000000F'; // OP Stack GasPriceOracle
const NODE_INTERFACE = '0x00000000000000000000000000000000000000C8'; // Arbitrum NodeInterface
const ETH_USD = '0x5f4eC3Df9cbd43714FE2740f5E3616155c5b8419'; // Chainlink ETH/USD on Ethereum mainnet
const VERIFIER = VERIFIER_ADDRESSES[11155111]!;
const TX_OVERHEAD = 50n; // bytes an unsigned transaction adds around its calldata

const NETS = {
  ethereum: 'https://ethereum-rpc.publicnode.com',
  base: 'https://base-rpc.publicnode.com',
  optimism: 'https://optimism-rpc.publicnode.com',
  arbitrum: 'https://arbitrum-one-rpc.publicnode.com',
} as const;
type Net = keyof typeof NETS;

// gasEstimateL1Component is payable on chain; it is declared view here so viem will eth_call it, which is all we do.
const ABI = parseAbi([
  'function getL1FeeUpperBound(uint256 unsignedTxSize) view returns (uint256)',
  'function gasEstimateL1Component(address to, bool contractCreation, bytes data) view returns (uint64 gasEstimateForL1, uint256 baseFee, uint256 l1BaseFeeEstimate)',
  'function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)',
]);

function within<T>(ms: number, work: Promise<T>): Promise<T> {
  return Promise.race([work, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))]);
}

const client = (net: Net) => createPublicClient({ transport: http(NETS[net], { timeout: 8_000, retryCount: 0 }) });

async function feeWei(net: Net, calldata: `0x${string}`): Promise<bigint> {
  const c = client(net);
  if (net === 'ethereum') return CHECK_GAS * (await c.getGasPrice());
  if (net === 'arbitrum') {
    const [l1Gas, baseFee] = await c.readContract({ address: NODE_INTERFACE, abi: ABI, functionName: 'gasEstimateL1Component', args: [VERIFIER, false, calldata] });
    return (CHECK_GAS + l1Gas) * baseFee;
  }
  const size = BigInt((calldata.length - 2) / 2) + TX_OVERHEAD;
  const [gasPrice, l1Fee] = await Promise.all([c.getGasPrice(), c.readContract({ address: ORACLE, abi: ABI, functionName: 'getL1FeeUpperBound', args: [size] })]);
  return CHECK_GAS * gasPrice + l1Fee;
}

async function usdPerEth(): Promise<number> {
  const [, answer] = await client('ethereum').readContract({ address: ETH_USD, abi: ABI, functionName: 'latestRoundData' });
  return Number(answer) / 1e8;
}

/** What `gas` and a transaction of `txBytes` would cost on Base mainnet right now, in dollars (formatted). */
export async function baseMainnetUsd(gas: bigint, txBytes: number): Promise<string> {
  const c = client('base');
  const [gasPrice, l1Fee, rate] = await within(
    10_000,
    Promise.all([c.getGasPrice(), c.readContract({ address: ORACLE, abi: ABI, functionName: 'getL1FeeUpperBound', args: [BigInt(txBytes)] }), usdPerEth()]),
  );
  return fmtUsd((Number(gas * gasPrice + l1Fee) / 1e18) * rate);
}

const sig2 = new Intl.NumberFormat('en-US', { minimumSignificantDigits: 2, maximumSignificantDigits: 2 });
const cents = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtUsd = (v: number) => `$${v >= 0.1 ? cents.format(v) : sig2.format(v)}`;
const fmtEth = (wei: bigint) => `${sig2.format(Number(wei) / 1e18)} ETH`;

/** Prices one check on each network once the table scrolls into view and a signature exists to price; the cheapest rollup becomes the headline figure. */
export function mountPrices(table: HTMLTableElement, best: HTMLElement, bestUnit: HTMLElement) {
  let calldata: `0x${string}` | undefined;
  let visible = false;
  let started = false;
  const cell = (net: Net, part: 'usd' | 'ratio') => table.querySelector<HTMLElement>(`tr[data-price="${net}"] .${part}`)!;
  const name = (net: Net) => table.querySelector(`tr[data-price="${net}"] th`)!.textContent!;

  async function run() {
    if (started || !visible || !calldata) return;
    started = true;
    const nets = Object.keys(NETS) as Net[];
    nets.forEach((n) => (cell(n, 'usd').textContent = 'pricing…'));
    const [rate, ...fees] = await Promise.allSettled([within(10_000, usdPerEth()), ...nets.map((n) => within(10_000, feeWei(n, calldata!)))]);
    const ethFee = fees[0].status === 'fulfilled' ? fees[0].value : undefined;
    // Without Chainlink's ETH price, figures stay in ETH rather than going blank.
    const usd = rate.status === 'fulfilled' ? (wei: bigint) => fmtUsd((Number(wei) / 1e18) * rate.value) : fmtEth;
    nets.forEach((net, i) => {
      const fee = fees[i];
      if (fee.status === 'rejected') {
        cell(net, 'usd').textContent = 'couldn’t price';
        return;
      }
      cell(net, 'usd').textContent = usd(fee.value);
      if (net !== 'ethereum' && ethFee && fee.value > 0n) cell(net, 'ratio').textContent = `${Math.round(Number(ethFee) / Number(fee.value)).toLocaleString('en-US')}× cheaper`;
    });

    const rollups = nets.flatMap((net, i) => {
      const fee = fees[i];
      return net !== 'ethereum' && fee.status === 'fulfilled' ? [{ net, wei: fee.value }] : [];
    });
    if (!rollups.length) {
      bestUnit.textContent = 'couldn’t reach any network to price a check';
      return;
    }
    const cheapest = rollups.reduce((a, b) => (b.wei < a.wei ? b : a));
    best.textContent = usd(cheapest.wei);
    bestUnit.textContent = `for one check on ${name(cheapest.net)}${ethFee ? `, against ${usd(ethFee)} on Ethereum` : ''}`;
  }

  new IntersectionObserver(
    (entries, observer) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      visible = true;
      observer.disconnect();
      void run();
    },
    { rootMargin: '200px' },
  ).observe(table);

  return {
    /** Any signature's calldata will do: every check carries the same number of bytes. */
    setCalldata(data: `0x${string}`) {
      calldata = data;
      void run();
    },
  };
}
