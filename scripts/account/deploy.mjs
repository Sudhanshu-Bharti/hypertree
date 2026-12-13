// Deploys the post-quantum account (v1 factory, v2 authenticator, implementation and factory) and the qDEMO token through the CREATE2 deployer, or reports that they are
// already there.
//   node scripts/account/deploy.mjs <sepolia|base-sepolia|op-sepolia|arbitrum-sepolia> [--broadcast]
// Env: DEPLOYER_KEY (only needed with --broadcast), RPC_URL (optional). Without --broadcast nothing is sent.
import { createPublicClient, createWalletClient, http, bytesToHex, concat, formatEther, zeroHash } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia, baseSepolia, optimismSepolia, arbitrumSepolia } from 'viem/chains';
import { CREATE2_DEPLOYER, accountAddresses, buildAccount } from './build.mjs';

const VERIFIER = '0xd89b7F9725fB8404b9125a89e54ED9B5D9de987c';
const CHAINS = {
  sepolia: { chain: sepolia, rpc: 'https://ethereum-sepolia-rpc.publicnode.com' },
  'base-sepolia': { chain: baseSepolia, rpc: 'https://base-sepolia-rpc.publicnode.com' },
  'op-sepolia': { chain: optimismSepolia, rpc: 'https://optimism-sepolia-rpc.publicnode.com' },
  'arbitrum-sepolia': { chain: arbitrumSepolia, rpc: 'https://arbitrum-sepolia-rpc.publicnode.com' },
};

const [network, flag] = process.argv.slice(2);
const target = CHAINS[network];
if (!target) {
  console.error(`usage: node scripts/account/deploy.mjs <${Object.keys(CHAINS).join('|')}> [--broadcast]`);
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
const hasCode = async (address) => ((await client.getCode({ address })) ?? '0x') !== '0x';
if (!(await hasCode(VERIFIER))) {
  console.error(`no verifier at ${VERIFIER} on ${network}: the account needs the verifier, deploy it first`);
  process.exit(1);
}

const built = buildAccount();
const addresses = accountAddresses();
const todo = [];
// v2 deploys in order: the factory is built around the implementation's address.
for (const name of ['factory', 'token', 'authenticator', 'implementation', 'factoryV2']) {
  const code = (await client.getCode({ address: addresses[name] })) ?? '0x';
  if (code === '0x') {
    todo.push(name);
    continue;
  }
  if (code.toLowerCase() !== bytesToHex(built[name].runtime).toLowerCase()) {
    console.error(`code at ${addresses[name]} on ${network} is NOT the expected ${name}`);
    process.exit(1);
  }
  console.log(`${name} already deployed at ${addresses[name]} on ${network}`);
}
if (!todo.length) process.exit(0);

if (!(await hasCode(CREATE2_DEPLOYER))) {
  console.error(`no CREATE2 deployer at ${CREATE2_DEPLOYER} on ${network}: nothing sent`);
  process.exit(1);
}
for (const name of todo) console.log(`${name} would deploy at ${addresses[name]}`);
if (!process.env.DEPLOYER_KEY) {
  console.log('no DEPLOYER_KEY: dry run only');
  process.exit(0);
}
const account = privateKeyToAccount(process.env.DEPLOYER_KEY);
const wallet = createWalletClient({ account, chain: target.chain, transport });
console.log(`deployer ${account.address}, balance ${formatEther(await client.getBalance({ address: account.address }))} ETH`);
for (const name of todo) {
  const data = concat([zeroHash, bytesToHex(built[name].initcode)]);
  const gas = await client.estimateGas({ account, to: CREATE2_DEPLOYER, data });
  if (!broadcast) {
    console.log(`${name}: gas estimate ${gas}; dry run: pass --broadcast to send`);
    continue;
  }
  const hash = await wallet.sendTransaction({ to: CREATE2_DEPLOYER, data, gas: (gas * 12n) / 10n });
  const receipt = await client.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error(`${name} deploy reverted: ${hash}`);
  const code = await client.getCode({ address: addresses[name] });
  if (code?.toLowerCase() !== bytesToHex(built[name].runtime).toLowerCase()) throw new Error(`deployed ${name} code differs from the build`);
  console.log(`${name} deployed at ${addresses[name]} on ${network}, tx ${hash}`);
}
