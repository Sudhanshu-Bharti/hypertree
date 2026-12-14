// Submits the audited verifier's source to Sourcify for one chain and waits for the verdict.
//   node scripts/verifier/sourcify.mjs <chainId> [creationTxHash] [--contract verifier|factory|token|authenticator|implementation|factoryV2]
import { auditedInput, buildAudited, solcVersion } from './build.mjs';
import { verifierAddress } from './address.mjs';
import { accountAddresses, accountInput, accountSolcVersion, buildAccount } from '../account/build.mjs';

const API = 'https://sourcify.dev/server';
const args = process.argv.slice(2);
const at = args.indexOf('--contract');
const contract = at >= 0 ? args.splice(at, 2)[1] : 'verifier';
const [chainId, creationTransactionHash] = args;
if (!/^\d+$/.test(chainId ?? '') || !['verifier', 'factory', 'token', 'authenticator', 'implementation', 'factoryV2'].includes(contract)) {
  console.error('usage: node scripts/verifier/sourcify.mjs <chainId> [creationTxHash] [--contract verifier|factory|token|authenticator|implementation|factoryV2]');
  process.exit(2);
}
const target = contract === 'verifier'
  ? (buildAudited(), { address: verifierAddress(), input: auditedInput(), version: solcVersion(), id: 'LeanSphincs.sol:LeanSphincs' }) // buildAudited throws unless the input still compiles to the audited bytecode
  : { address: accountAddresses()[contract], input: accountInput(), version: accountSolcVersion(), id: buildAccount()[contract].identifier };
const { address } = target;
const res = await fetch(`${API}/v2/verify/${chainId}/${address}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    stdJsonInput: target.input,
    compilerVersion: target.version,
    contractIdentifier: target.id,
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
