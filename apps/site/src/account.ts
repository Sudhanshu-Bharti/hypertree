// The visitor's post-quantum account on Base Sepolia: an ERC-4337 v0.7 account v2 (contracts/account/QsAccountV2.sol)
// whose admin is the playground's leanSPHINCS key, with an optional recovery address. Pimlico bundles the operation and
// its paymaster pays the gas.
import { concat, createPublicClient, decodeErrorResult, defineChain, encodeFunctionData, HttpRequestError, http, isAddress, parseAbi, TimeoutError, toHex, type Hex } from 'viem';
import { createBundlerClient, createPaymasterClient, entryPoint07Abi, getUserOperationHash, toSmartAccount } from 'viem/account-abstraction';
import { ACCOUNT_ADDRESSES, ACCOUNT_V2, ACCOUNT_V2_GAS, ENTRYPOINT_V07, k1Row, leanSphincsRow, v2Message, v2Signature, type ActorRow } from '@quantum-sign/core';
import { baseMainnetUsd } from './price';

const baseSepolia = defineChain({
  id: 84532,
  name: 'Base Sepolia',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: ['https://base-sepolia-rpc.publicnode.com'] } },
});
const EXPLORER = 'https://sepolia.basescan.org';
const KEY = import.meta.env.VITE_PIMLICO_API_KEY as string | undefined;
const POLICY = import.meta.env.VITE_PIMLICO_POLICY_ID as string | undefined;
const E18 = 10n ** 18n;

const ROW = '(bytes32 actorId, (address authenticator, uint16 scope) config)';
const FACTORY_ABI = parseAbi([`function createAccount(${ROW}[] actors, uint256 salt) returns (address)`, `function getAddress(${ROW}[] actors, uint256 salt) view returns (address)`]);
const ACCOUNT_ABI = parseAbi(['function executeBatch((address to, uint256 value, bytes data)[] calls)']);
const TOKEN_ABI = parseAbi(['function mint(address to, uint256 amount)', 'function transfer(address to, uint256 amount) returns (bool)']);


class SponsorshipRefused extends Error {}

/** The first error of this class in the cause chain, if any (viem wraps what the paymaster threw). */
function find<T>(e: unknown, cls: abstract new (...a: never[]) => T): T | undefined {
  for (let x = e; x; x = (x as { cause?: unknown }).cause) if (x instanceof cls) return x;
}
const unreachable = (e: unknown) => Boolean(find(e, HttpRequestError) || find(e, TimeoutError));
const detail = (e: unknown) => {
  const err = e as { details?: string; shortMessage?: string; message?: string };
  return err.details || err.shortMessage || err.message || String(e);
};
function explain(e: unknown): string {
  const refused = find(e, SponsorshipRefused);
  if (refused) return `sponsorship refused: ${refused.message}`;
  const failed = find(e, HttpRequestError);
  if (failed?.status === 401 || failed?.status === 403) return 'Pimlico refused the API key';
  if (unreachable(e)) {
    const where = /pimlico/i.test((failed ?? find(e, TimeoutError))?.message ?? '') ? 'Pimlico' : 'Base Sepolia';
    return `couldn’t reach ${where}. Try again shortly.`;
  }
  return detail(e);
}
/** A revert reason as text: Error(string) and Panic are decoded, anything else stays hex. */
function revertText(reason: string | undefined): string {
  if (!reason || reason === '0x') return 'no reason given';
  try {
    const { errorName, args } = decodeErrorResult({ abi: [], data: reason as Hex });
    return errorName === 'Error' ? String(args?.[0]) : `${errorName}(${(args ?? []).join(', ')})`;
  } catch {
    return reason;
  }
}

const short = (hash: Hex) => `${hash.slice(0, 10)}…${hash.slice(-4)}`;

type Deps = { signRaw(message: Uint8Array): Promise<Uint8Array>; publicKey(): Uint8Array | undefined };

export function mountAccount(root: HTMLElement, deps: Deps) {
  const $ = <T extends HTMLElement>(sel: string) => root.querySelector<T>(sel)!;
  const address = $<HTMLOutputElement>('#account-address');
  const status = $<HTMLOutputElement>('#account-status');
  const button = $<HTMLButtonElement>('[data-action="account-send"]');
  const result = $<HTMLElement>('#account-result');
  const tx = $<HTMLAnchorElement>('#account-tx');
  const gas = $<HTMLOutputElement>('#account-gas');
  const cost = $<HTMLOutputElement>('#account-cost');
  const recipient = $<HTMLInputElement>('#recipient');
  const recovery = $<HTMLInputElement>('#recovery');

  const client = createPublicClient({ chain: baseSepolia, transport: http(undefined, { timeout: 15_000, retryCount: 0 }) });
  const pimlico = KEY ? `https://api.pimlico.io/v2/84532/rpc?apikey=${encodeURIComponent(KEY)}` : undefined;
  let generation = 0; // bumps on every key change; answers for an older key are dropped
  const deployed = new Set<Hex>(); // accounts this page saw deployed; the public RPC can lag behind the bundler

  const setStatus = (text: string, tone: 'ok' | 'bad' | 'cool' | 'idle') => {
    status.value = text;
    status.dataset.tone = tone;
  };
  const reset = () => {
    result.hidden = true;
    button.disabled = !pimlico || !deps.publicKey() || !rows();
    setStatus(pimlico ? 'not sent' : 'Sending is off: no Pimlico key', 'idle');
  };
  reset();

  /** The account's first rows: this key as admin, and the recovery address if one is given. Undefined if it isn't an address. */
  function rows(publicKey = deps.publicKey()): ActorRow[] | undefined {
    if (!publicKey) return undefined;
    const r = recovery.value.trim();
    if (r && !isAddress(r)) return undefined;
    return r ? [leanSphincsRow(publicKey), k1Row(r as Hex, 1)] : [leanSphincsRow(publicKey)];
  }

  async function smartAccount(publicKey: Uint8Array, first: ActorRow[], onSigned?: () => void) {
    const sender = await client.readContract({ address: ACCOUNT_V2.factory, abi: FACTORY_ABI, functionName: 'getAddress', args: [first, 0n] });
    return toSmartAccount({
      client,
      entryPoint: { abi: entryPoint07Abi, address: ENTRYPOINT_V07, version: '0.7' },
      getAddress: async () => sender,
      getFactoryArgs: async () => deployed.has(sender) ? { factory: undefined, factoryData: undefined } : ({ factory: ACCOUNT_V2.factory, factoryData: encodeFunctionData({ abi: FACTORY_ABI, functionName: 'createAccount', args: [first, 0n] }) }),
      encodeCalls: async (calls) =>
        encodeFunctionData({ abi: ACCOUNT_ABI, functionName: 'executeBatch', args: [calls.map((c) => ({ to: c.to, value: c.value ?? 0n, data: c.data ?? '0x' }))] }),
      // The authenticator, then random bytes of a real key and signature's length: the account answers "invalid" without
      // reverting, and calldata gas and the L1 fee are estimated as for a real signature (zero bytes would price lower).
      getStubSignature: async () => concat([ACCOUNT_V2.authenticator, toHex(crypto.getRandomValues(new Uint8Array(36 + 5646)))]),
      // The stub stops the verifier at its first failed check, so the bundler's validation estimate is too low: pin the
      // measured limit instead. It is set before the paymaster signs the operation.
      userOperation: {
        estimateGas: async (op) => ({ verificationGasLimit: op.factory ? ACCOUNT_V2_GAS.verificationDeploy : ACCOUNT_V2_GAS.verification }),
      },
      async signUserOperation(op) {
        const hash = getUserOperationHash({ userOperation: { ...op, sender }, entryPointAddress: ENTRYPOINT_V07, entryPointVersion: '0.7', chainId: baseSepolia.id });
        const signature = v2Signature(publicKey, await deps.signRaw(v2Message(hash)));
        onSigned?.();
        return signature;
      },
      signMessage: async () => {
        throw new Error('this account signs user operations only');
      },
      signTypedData: async () => {
        throw new Error('this account signs user operations only');
      },
    });
  }

  async function showAddress() {
    const mine = ++generation;
    const publicKey = deps.publicKey();
    const show = (text: string, found = false) => {
      if (mine !== generation) return;
      address.value = text;
      address.toggleAttribute('data-found', found);
    };
    show(publicKey ? 'finding…' : 'none yet');
    if (!publicKey) return;
    const first = rows(publicKey);
    if (!first) return show('check the recovery address');
    try {
      show((await smartAccount(publicKey, first)).address, true);
    } catch (e) {
      show(unreachable(e) ? 'couldn’t reach Base Sepolia' : 'couldn’t look it up');
    }
  }

  async function send() {
    const to = recipient.value.trim();
    if (!isAddress(to, { strict: false })) return setStatus('not an address', 'bad');
    if (!isAddress(to)) return setStatus('the capital letters don’t match this address’s checksum', 'bad');
    const publicKey = deps.publicKey();
    const first = rows(publicKey);
    if (!pimlico || !publicKey || !first) return;
    const mine = generation;
    const live = () => mine === generation;
    let sent: Hex | undefined; // once the bundler has the operation, a later failure must not read as "never sent"
    button.disabled = true;
    result.hidden = true;
    setStatus('signing…', 'cool');
    try {
      const account = await smartAccount(publicKey, first, () => live() && setStatus('sending…', 'cool'));
      const pm = createPaymasterClient({ transport: http(pimlico, { timeout: 15_000, retryCount: 0 }) });
      const guard = <A extends unknown[], R>(fn: (...a: A) => Promise<R>) => async (...a: A) => {
        try {
          return await fn(...a);
        } catch (e) {
          if (unreachable(e) || /\bAA\d\d\b/.test(detail(e))) throw e; // AA codes are the account's or EntryPoint's, not a refusal
          throw new SponsorshipRefused(detail(e));
        }
      };
      const bundler = createBundlerClient({
        account,
        client,
        transport: http(pimlico, { timeout: 15_000, retryCount: 0 }),
        paymaster: { getPaymasterStubData: guard(pm.getPaymasterStubData), getPaymasterData: guard(pm.getPaymasterData) },
        paymasterContext: POLICY ? { sponsorshipPolicyId: POLICY } : undefined,
        userOperation: {
          estimateFeesPerGas: async ({ bundlerClient }) => {
            const prices = await bundlerClient.request({ method: 'pimlico_getUserOperationGasPrice' } as never) as { fast: { maxFeePerGas: Hex; maxPriorityFeePerGas: Hex } };
            return { maxFeePerGas: BigInt(prices.fast.maxFeePerGas), maxPriorityFeePerGas: BigInt(prices.fast.maxPriorityFeePerGas) };
          },
        },
      });
      const calls = [
        { to: ACCOUNT_ADDRESSES.token, data: encodeFunctionData({ abi: TOKEN_ABI, functionName: 'mint', args: [account.address, 100n * E18] }) },
        { to: ACCOUNT_ADDRESSES.token, data: encodeFunctionData({ abi: TOKEN_ABI, functionName: 'transfer', args: [to, 10n * E18] }) },
      ];
      sent = await bundler.sendUserOperation({ calls });
      if (!live()) return;
      const receipt = await bundler.waitForUserOperationReceipt({ hash: sent, timeout: 60_000 });
      deployed.add(account.address); // validation ran, so the account exists even if the calls reverted
      if (!live()) return;
      if (!receipt.success) return setStatus(`reverted: ${revertText(receipt.reason)}`, 'bad');
      const { transactionHash, gasUsed, blockNumber } = receipt.receipt;
      setStatus(`included in block ${blockNumber.toLocaleString('en-US')}`, 'ok');
      tx.href = `${EXPLORER}/tx/${transactionHash}`;
      tx.textContent = short(transactionHash);
      gas.value = gasUsed.toLocaleString('en-US');
      cost.value = 'pricing…';
      result.hidden = false;
      const input = (await client.getTransaction({ hash: transactionHash })).input;
      const usd = await baseMainnetUsd(gasUsed, (input.length - 2) / 2);
      if (live()) cost.value = `about ${usd}`;
    } catch (e) {
      if (!live()) return;
      if (!result.hidden) cost.value = 'couldn’t price';
      else if (sent) setStatus(`sent as ${short(sent)}; couldn’t confirm it yet`, 'cool');
      else setStatus(explain(e), 'bad');
    } finally {
      if (live()) button.disabled = !pimlico || !deps.publicKey() || !rows();
    }
  }

  // A different recovery address is a different account: show it, and forget answers about the old one.
  recovery.addEventListener('change', () => {
    reset();
    void showAddress();
  });

  return {
    send,
    /** Call after the key changes: shows the new account and forgets any answer about the old one. */
    keyChanged() {
      reset();
      void showAddress();
    },
  };
}
