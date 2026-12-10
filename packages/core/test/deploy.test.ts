import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { buildAudited } from '../../../scripts/verifier/build.mjs';
import { buildAccount } from '../../../scripts/account/build.mjs';
import { ACCOUNT_ADDRESSES } from '../src/index.js';

const script = (name: string) => fileURLToPath(new URL(`../../../scripts/verifier/${name}`, import.meta.url));
const VERIFIER = '0xd89b7f9725fb8404b9125a89e54ed9b5d9de987c';
const DEPLOYER = '0x4e59b44847b379578588920ca78fbf26c0b4956c';
const RUNTIME = '0x' + Buffer.from(buildAudited().runtime).toString('hex');

// A JSON-RPC endpoint with a chosen chain id and chosen code at the verifier and deployer addresses.
async function fakeRpc({ chainId, verifier = '0x', deployer = '0x6000', more = {} }: { chainId: number; verifier?: string; deployer?: string; more?: Record<string, string> }) {
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const { id, method, params } = JSON.parse(body);
      const code: Record<string, string> = { [VERIFIER]: verifier, [DEPLOYER]: deployer, ...more };
      const result =
        method === 'eth_chainId' ? `0x${chainId.toString(16)}`
        : method === 'eth_getCode' ? (code[String(params[0]).toLowerCase()] ?? '0x')
        : method === 'eth_call' ? '0x' + '0'.repeat(63) + '1'
        : null;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ jsonrpc: '2.0', id, result }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() };
}

// async spawn: the fake RPC lives in this process, so the event loop must stay free
function run(args: string[], env: Record<string, string> = {}) {
  return new Promise<{ status: number | null; out: string; err: string }>((resolve) => {
    const child = spawn(process.execPath, args, { env: { ...process.env, DEPLOYER_KEY: '', ...env } });
    let out = '';
    let err = '';
    child.stdout.on('data', (c) => (out += c));
    child.stderr.on('data', (c) => (err += c));
    child.on('close', (status) => resolve({ status, out, err }));
  });
}

async function deploy(rpcOpts: Parameters<typeof fakeRpc>[0], args: string[], env: Record<string, string> = {}, path = script('deploy.mjs')) {
  const rpc = await fakeRpc(rpcOpts);
  try {
    return await run([path, ...args], { RPC_URL: rpc.url, ...env });
  } finally {
    rpc.close();
  }
}

test('refuses an RPC whose chain is not the network asked for', async () => {
  const r = await deploy({ chainId: 11155111, verifier: RUNTIME }, ['base-sepolia']);
  expect(r.out).not.toContain('already deployed');
  expect(r.err).toMatch(/chain id 11155111.*base-sepolia.*84532/);
  expect(r.status).toBe(1);
}, 90_000);

test('refuses a chain without the CREATE2 deployer', async () => {
  const r = await deploy({ chainId: 84532, deployer: '0x' }, ['base-sepolia']);
  expect(r.err).toMatch(/CREATE2 deployer/);
  expect(r.status).toBe(1);
}, 90_000);

test('--broadcast without DEPLOYER_KEY fails instead of passing as a dry run', async () => {
  const r = await deploy({ chainId: 84532 }, ['base-sepolia', '--broadcast']);
  expect(r.err).toMatch(/DEPLOYER_KEY/);
  expect(r.status).toBe(1);
}, 90_000);

test('reports an existing audited deployment and checks it with a fresh signature', async () => {
  const r = await deploy({ chainId: 11155111, verifier: RUNTIME }, ['sepolia']);
  expect(r.out).toContain('already deployed');
  expect(r.out).toContain('= true');
  expect(r.status).toBe(0);
}, 90_000);

test.each([
  ['base-sepolia', 84532],
  ['op-sepolia', 11155420],
  ['arbitrum-sepolia', 421614],
])('knows the L2 testnet %s (chain id %i)', async (network, chainId) => {
  const r = await deploy({ chainId, verifier: RUNTIME }, [network]);
  expect(r.out).toContain(`already deployed at 0xd89b7F9725fB8404b9125a89e54ED9B5D9de987c on ${network}`);
  expect(r.status).toBe(0);
}, 90_000);

test('hoodi is no longer a deploy target', async () => {
  const r = await deploy({ chainId: 560048, verifier: RUNTIME }, ['hoodi']);
  expect(r.err).toMatch(/^usage: .*<sepolia\|base-sepolia\|op-sepolia\|arbitrum-sepolia>/);
  expect(r.status).toBe(2);
}, 90_000);

test('address.mjs prints the verifier address when run directly', async () => {
  const r = await run([script('address.mjs')]);
  expect(r.out.trim().toLowerCase()).toBe(VERIFIER);
}, 90_000);

// scripts/account/deploy.mjs: the account factory and qDEMO token
const ACCOUNT_DEPLOY = fileURLToPath(new URL('../../../scripts/account/deploy.mjs', import.meta.url));
const built = buildAccount();
const hex = (b: Uint8Array) => '0x' + Buffer.from(b).toString('hex');
const deployed = { [ACCOUNT_ADDRESSES.factory.toLowerCase()]: hex(built.factory.runtime), [ACCOUNT_ADDRESSES.token.toLowerCase()]: hex(built.token.runtime) };
const deployAccount = (opts: Parameters<typeof fakeRpc>[0], args: string[], env: Record<string, string> = {}) => deploy(opts, args, env, ACCOUNT_DEPLOY);

test('account deploy refuses an RPC on the wrong chain', async () => {
  const r = await deployAccount({ chainId: 11155111, verifier: RUNTIME }, ['base-sepolia']);
  expect(r.err).toMatch(/chain id 11155111.*base-sepolia.*84532/);
  expect(r.status).toBe(1);
}, 90_000);

test('account deploy refuses a chain without the CREATE2 deployer', async () => {
  const r = await deployAccount({ chainId: 84532, verifier: RUNTIME, deployer: '0x' }, ['base-sepolia']);
  expect(r.err).toMatch(/CREATE2 deployer/);
  expect(r.status).toBe(1);
}, 90_000);

test('account deploy refuses a chain without the verifier', async () => {
  const r = await deployAccount({ chainId: 84532 }, ['base-sepolia']);
  expect(r.err).toMatch(/account needs the verifier/);
  expect(r.status).toBe(1);
}, 90_000);

test('account deploy: --broadcast without DEPLOYER_KEY fails', async () => {
  const r = await deployAccount({ chainId: 84532, verifier: RUNTIME }, ['base-sepolia', '--broadcast']);
  expect(r.err).toMatch(/DEPLOYER_KEY/);
  expect(r.status).toBe(1);
}, 90_000);

test('account deploy reports factory and token already deployed', async () => {
  const r = await deployAccount({ chainId: 84532, verifier: RUNTIME, more: deployed }, ['base-sepolia']);
  expect(r.out).toContain(`factory already deployed at ${ACCOUNT_ADDRESSES.factory} on base-sepolia`);
  expect(r.out).toContain(`token already deployed at ${ACCOUNT_ADDRESSES.token} on base-sepolia`);
  expect(r.status).toBe(0);
}, 90_000);

test('account deploy refuses foreign code at the factory address', async () => {
  const r = await deployAccount({ chainId: 84532, verifier: RUNTIME, more: { [ACCOUNT_ADDRESSES.factory.toLowerCase()]: '0x6000' } }, ['base-sepolia']);
  expect(r.err).toMatch(/NOT the expected factory/);
  expect(r.status).toBe(1);
}, 90_000);

test('account deploy dry run names what it would deploy', async () => {
  const r = await deployAccount({ chainId: 421614, verifier: RUNTIME }, ['arbitrum-sepolia']);
  expect(r.out).toContain(`factory would deploy at ${ACCOUNT_ADDRESSES.factory}`);
  expect(r.out).toContain('no DEPLOYER_KEY: dry run only');
  expect(r.status).toBe(0);
}, 90_000);
