// Compiles the post-quantum account contracts (contracts/account/) and computes where they land through the CREATE2
// deployer with salt 0, the same on every chain.
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { getContractAddress, toHex, zeroHash } from 'viem';

const solc = createRequire(import.meta.url)('solc');

const DIR = new URL('../../contracts/account/', import.meta.url);
export const CREATE2_DEPLOYER = '0x4e59b44847b379578588920cA78FbF26c0B4956C';
const hexToBytes = (hex) => Uint8Array.from(Buffer.from(hex, 'hex'));

/** Standard-JSON input: also what Sourcify verifies against. */
export function accountInput() {
  const sources = {};
  for (const f of readdirSync(DIR).filter((f) => f.endsWith('.sol')).sort()) sources[f] = { content: readFileSync(new URL(f, DIR), 'utf8') };
  return {
    language: 'Solidity',
    sources,
    settings: {
      evmVersion: 'cancun',
      optimizer: { enabled: true, runs: 200 },
      outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object'] } },
    },
  };
}

/** e.g. 0.8.39+commit.<hash>, the form Sourcify expects. */
export const accountSolcVersion = () => solc.version().match(/^\d+\.\d+\.\d+\+commit\.[0-9a-f]+/)[0];

let cache;
export function buildAccount() {
  if (cache) return cache;
  if (!solc.version().startsWith('0.8.39+')) throw new Error(`solc 0.8.39 required, got ${solc.version()}`);
  const out = JSON.parse(solc.compile(JSON.stringify(accountInput())));
  const errors = (out.errors ?? []).filter((e) => e.severity === 'error');
  if (errors.length) throw new Error(errors.map((e) => e.formattedMessage).join('\n'));
  const pick = (file, name) => {
    const c = out.contracts[file][name];
    return { abi: c.abi, initcode: hexToBytes(c.evm.bytecode.object), runtime: hexToBytes(c.evm.deployedBytecode.object), identifier: `${file}:${name}` };
  };
  return (cache = { factory: pick('QsAccountFactory.sol', 'QsAccountFactory'), token: pick('QsDemoToken.sol', 'QsDemoToken'), account: pick('QsAccount.sol', 'QsAccount') });
}

export function accountAddresses() {
  const { factory, token } = buildAccount();
  const at = (initcode) => getContractAddress({ opcode: 'CREATE2', from: CREATE2_DEPLOYER, salt: zeroHash, bytecode: toHex(initcode) });
  return { factory: at(factory.initcode), token: at(token.initcode) };
}

