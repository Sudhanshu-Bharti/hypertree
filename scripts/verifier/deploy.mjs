// Deploys the audited leanSPHINCS verifier through the CREATE2 deployer, or reports that it is already there.
//   node scripts/verifier/deploy.mjs <sepolia|hoodi|base-sepolia|op-sepolia|arbitrum-sepolia> [--broadcast]
// Env: DEPLOYER_KEY (only needed with --broadcast), RPC_URL (optional). Without --broadcast nothing is sent.
import { createPublicClient, createWalletClient, http, bytesToHex, concat, formatEther } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia, hoodi, baseSepolia, optimismSepolia, arbitrumSepolia } from 'viem/chains';
import { buildAudited } from './build.mjs';
import { CREATE2_DEPLOYER, SALT, verifierAddress } from './address.mjs';

const CHAINS = {
  sepolia: { chain: sepolia, rpc: 'https://ethereum-sepolia-rpc.publicnode.com' },
  hoodi: { chain: hoodi, rpc: 'https://ethereum-hoodi-rpc.publicnode.com' },
  'base-sepolia': { chain: baseSepolia, rpc: 'https://base-sepolia-rpc.publicnode.com' },
  'op-sepolia': { chain: optimismSepolia, rpc: 'https://optimism-sepolia-rpc.publicnode.com' },
  'arbitrum-sepolia': { chain: arbitrumSepolia, rpc: 'https://arbitrum-sepolia-rpc.publicnode.com' },
};

const [network, flag] = process.argv.slice(2);
const target = CHAINS[network];
if (!target) {
  console.error(`usage: node scripts/verifier/deploy.mjs <${Object.keys(CHAINS).join('|')}> [--broadcast]`);
  process.exit(2);
}
const broadcast = flag === '--broadcast';
if (broadcast && !process.env.DEPLOYER_KEY) {
  console.error('--broadcast needs DEPLOYER_KEY (a throwaway key funded on this network)');
  process.exit(1);
}
const transport = http(process.env.RPC_URL || target.rpc);
const client = createPublicClient({ chain: target.chain, transport });
const rpcChainId = await client.getChainId();
if (rpcChainId !== target.chain.id) {
  console.error(`RPC is on chain id ${rpcChainId}, but ${network} is ${target.chain.id}: check RPC_URL`);
  process.exit(1);
}

const { initcode, runtime } = buildAudited(); // throws unless byte-identical to the audited artifact
const address = verifierAddress();
const runtimeHex = bytesToHex(runtime);

async function checkWithSignature() {
  const core = await import('../../packages/core/dist/index.js').catch(() => {
    throw new Error('packages/core is not built: run pnpm build:wasm && pnpm --filter @quantum-sign/core build');
  });
  const key = await core.generateKey();
  const m = core.messageFromText(`deploy check ${new Date().toISOString()}`);
  const data = core.verifierCalldata(key.publicKey, m, key.sign(m));
  const { data: ret } = await client.call({ to: address, data });
  if (!ret || BigInt(ret) !== 1n) throw new Error('eth_call verify did not return true');
  console.log('eth_call verify(fresh signature) = true');
}

const code = await client.getCode({ address });
if (code && code !== '0x') {
  if (code.toLowerCase() !== runtimeHex.toLowerCase()) {
    console.error(`code at ${address} on ${network} is NOT the audited verifier`);
    process.exit(1);
  }
  console.log(`already deployed at ${address} on ${network}`);
  await checkWithSignature();
  process.exit(0);
}

const deployerCode = await client.getCode({ address: CREATE2_DEPLOYER });
if (!deployerCode || deployerCode === '0x') {
  console.error(`no CREATE2 deployer at ${CREATE2_DEPLOYER} on ${network}: nothing sent`);
  process.exit(1);
}
const data = concat([SALT, bytesToHex(initcode)]);
console.log(`network ${network}, predicted address ${address}`);
if (!process.env.DEPLOYER_KEY) {
  console.log('no DEPLOYER_KEY: dry run only');
  process.exit(0);
}
const account = privateKeyToAccount(process.env.DEPLOYER_KEY);
const gas = await client.estimateGas({ account, to: CREATE2_DEPLOYER, data });
const balance = await client.getBalance({ address: account.address });
console.log(`deployer ${account.address}, balance ${formatEther(balance)} ETH, gas estimate ${gas}`);
if (!broadcast) {
  console.log('dry run: pass --broadcast to send');
  process.exit(0);
}
const wallet = createWalletClient({ account, chain: target.chain, transport });
const hash = await wallet.sendTransaction({ to: CREATE2_DEPLOYER, data, gas: (gas * 12n) / 10n });
console.log(`sent ${hash}`);
const receipt = await client.waitForTransactionReceipt({ hash });
if (receipt.status !== 'success') throw new Error(`deploy transaction reverted: ${hash}`);
const deployed = await client.getCode({ address });
if (deployed?.toLowerCase() !== runtimeHex.toLowerCase()) throw new Error('deployed code differs from the audited runtime');
console.log(`deployed at ${address} on ${network}`);
await checkWithSignature();
