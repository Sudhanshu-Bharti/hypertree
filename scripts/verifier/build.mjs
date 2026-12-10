// Rebuilds the leanSPHINCS verifier exactly as lfglabs-dev/lean-sphincs-audit @ ad88c16 does, and refuses to return
// bytecode that differs from the artifact it formally verifies (contracts/audited/LeanSphincs.deployed.hex).
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const solc = createRequire(import.meta.url)('solc08_33');
const file = (name) => readFileSync(new URL(`../../contracts/audited/${name}`, import.meta.url), 'utf8');
const hexToBytes = (hex) => Uint8Array.from(Buffer.from(hex.replace(/^0x/, '').trim(), 'hex'));

/** Settings of the audit's scripts/gen_artifacts.py (= upstream evm/foundry.toml, solc 0.8.33). */
const AUDITED_SETTINGS = { viaIR: true, evmVersion: 'cancun', optimizer: { enabled: true, runs: 1_000_000 } };

/** The standard-JSON input the audit compiles; Sourcify verifies the deployment against the same input. */
export function auditedInput(settingsOverride = {}) {
  return {
    language: 'Solidity',
    sources: { 'LeanSphincs.sol': { content: file('LeanSphincs.sol') } },
    settings: {
      ...AUDITED_SETTINGS,
      ...settingsOverride,
      outputSelection: { '*': { '*': ['evm.bytecode.object', 'evm.deployedBytecode.object'] } },
    },
  };
}

/** e.g. 0.8.33+commit.<hash>, the form Sourcify expects. */
export const solcVersion = () => solc.version().match(/^\d+\.\d+\.\d+\+commit\.[0-9a-f]+/)[0];

/** @param {object} [settingsOverride] test hook only: proves drift is refused. */
export function buildAudited(settingsOverride = {}) {
  if (!solc.version().startsWith('0.8.33+')) throw new Error(`solc 0.8.33 required, got ${solc.version()}`);
  const out = JSON.parse(solc.compile(JSON.stringify(auditedInput(settingsOverride))));
  const errors = (out.errors ?? []).filter((e) => e.severity === 'error');
  if (errors.length) throw new Error(errors.map((e) => e.formattedMessage).join('\n'));
  const { evm } = out.contracts['LeanSphincs.sol'].LeanSphincs;
  const runtime = hexToBytes(evm.deployedBytecode.object);
  const audited = hexToBytes(file('LeanSphincs.deployed.hex'));
  if (Buffer.compare(Buffer.from(runtime), Buffer.from(audited)) !== 0) {
    throw new Error('compiled runtime bytecode differs from the audited artifact: refusing to use it');
  }
  return { initcode: hexToBytes(evm.bytecode.object), runtime };
}
