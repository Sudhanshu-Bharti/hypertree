// Submits the audited verifier's source to Sourcify for one chain and waits for the verdict.
//   node scripts/verifier/sourcify.mjs <chainId> [creationTxHash]
import { auditedInput, buildAudited, solcVersion } from './build.mjs';
import { verifierAddress } from './address.mjs';

const API = 'https://sourcify.dev/server';
const [chainId, creationTransactionHash] = process.argv.slice(2);
if (!/^\d+$/.test(chainId ?? '')) {
  console.error('usage: node scripts/verifier/sourcify.mjs <chainId> [creationTxHash]');
  process.exit(2);
}
buildAudited(); // throws unless the input below still compiles to the audited bytecode
const address = verifierAddress();
const res = await fetch(`${API}/v2/verify/${chainId}/${address}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    stdJsonInput: auditedInput(),
    compilerVersion: solcVersion(),
    contractIdentifier: 'LeanSphincs.sol:LeanSphincs',
    ...(creationTransactionHash && { creationTransactionHash }),
  }),
});
const submitted = await res.json();
if (!res.ok) {
  console.error(`sourcify refused (${res.status}): ${submitted.customCode ?? ''} ${submitted.message ?? JSON.stringify(submitted)}`);
  process.exit(res.status === 409 ? 0 : 1); // 409: already verified
}
for (let i = 0; i < 60; i++) {
  await new Promise((r) => setTimeout(r, 3_000));
  const job = await (await fetch(`${API}/v2/verify/${submitted.verificationId}`)).json();
  if (!job.isJobCompleted) continue;
  if (job.error) {
    console.error(`sourcify: ${job.error.customCode} ${job.error.message}`);
    process.exit(1);
  }
  const c = job.contract;
  console.log(`sourcify chain ${chainId}: ${c.match} (runtime ${c.runtimeMatch}, creation ${c.creationMatch}) https://repo.sourcify.dev/${chainId}/${address}`);
  process.exit(0);
}
console.error('sourcify: no verdict after 3 minutes');
process.exit(1);
