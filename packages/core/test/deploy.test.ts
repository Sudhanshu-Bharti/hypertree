import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { buildAudited } from '../../../scripts/verifier/build.mjs';

const script = fileURLToPath(new URL('../../../scripts/verifier/deploy.mjs', import.meta.url));

// An RPC that is Sepolia (chain id 0xaa36a7) and already holds the audited verifier.
async function fakeSepolia() {
  const code = '0x' + Buffer.from(buildAudited().runtime).toString('hex');
  const answers: Record<string, string> = { eth_chainId: '0xaa36a7', eth_getCode: code, eth_call: '0x' + '0'.repeat(63) + '1' };
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const { id, method } = JSON.parse(body);
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ jsonrpc: '2.0', id, result: answers[method] ?? null }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() };
}

test('deploy.mjs refuses an RPC whose chain is not the network asked for', async () => {
  const rpc = await fakeSepolia();
  try {
    // async spawn: the fake RPC lives in this process, so the event loop must stay free
    const run = await new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve) => {
      const child = spawn(process.execPath, [script, 'hoodi'], { env: { ...process.env, RPC_URL: rpc.url, DEPLOYER_KEY: '' } });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (c) => (stdout += c));
      child.stderr.on('data', (c) => (stderr += c));
      child.on('close', (status) => resolve({ status, stdout, stderr }));
    });
    expect(`${run.stdout}${run.stderr}`).not.toContain('already deployed');
    expect(run.stderr).toMatch(/chain id 11155111.*hoodi.*560048/);
    expect(run.status).toBe(1);
  } finally {
    rpc.close();
  }
}, 90_000);
