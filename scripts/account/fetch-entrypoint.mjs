// Copies EntryPoint v0.7's runtime code, and that of the SenderCreator it deploys, from Base Sepolia into
// vectors/entrypoint-v07.json, so tests can run a real handleOps offline. Run once; the test pins the sha256 values.
import { writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createPublicClient, getContractAddress, http } from 'viem';

const ENTRYPOINT = '0x0000000071727De22E5E9d8BAf0edAc6f37da032';
const SENDER_CREATOR = getContractAddress({ from: ENTRYPOINT, nonce: 1n }); // created in EntryPoint's constructor
const client = createPublicClient({ transport: http('https://base-sepolia-rpc.publicnode.com') });
const out = {};
for (const [name, address] of [['entryPoint', ENTRYPOINT], ['senderCreator', SENDER_CREATOR]]) {
  const code = await client.getCode({ address });
  if (!code || code === '0x') throw new Error(`no code at ${address}`);
  out[name] = { address, sha256: createHash('sha256').update(Buffer.from(code.slice(2), 'hex')).digest('hex'), code };
}
writeFileSync(new URL('../../vectors/entrypoint-v07.json', import.meta.url), JSON.stringify(out, null, 2) + '\n');
console.log(Object.fromEntries(Object.entries(out).map(([k, v]) => [k, `${v.address} sha256 ${v.sha256} (${(v.code.length - 2) / 2} B)`])));
