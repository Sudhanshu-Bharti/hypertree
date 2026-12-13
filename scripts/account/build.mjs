// Compiles the post-quantum account contracts (contracts/account/) and computes where they land through the CREATE2
// deployer with salt 0, the same on every chain.
import { readdirSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { createRequire } from 'node:module';
import { concat, encodeAbiParameters, getContractAddress, toHex, zeroHash } from 'viem';

const require = createRequire(import.meta.url);
const solc = require('solc');

const DIR = new URL('../../contracts/account/', import.meta.url);
export const CREATE2_DEPLOYER = '0x4e59b44847b379578588920cA78FbF26c0B4956C';
const hexToBytes = (hex) => Uint8Array.from(Buffer.from(hex, 'hex'));

/** Standard-JSON input: also what Sourcify verifies against. */
export function accountInput() {
  const sources = {};
  for (const f of readdirSync(DIR).filter((f) => f.endsWith('.sol')).sort()) sources[f] = { content: readFileSync(new URL(f, DIR), 'utf8') };
  // The OpenZeppelin files our sources import, and theirs, by the unit names solc gives them: Sourcify needs them all.
  const todo = Object.keys(sources);
  while (todo.length) {
    const unit = todo.pop();
    for (const [, path] of sources[unit].content.matchAll(/^import\s+(?:\{[^}]*\}\s+from\s+)?"([^"]+)"/gm)) {
      const name = path.startsWith('.') ? posix.normalize(posix.join(posix.dirname(unit), path)) : path;
      if (sources[name] || !name.startsWith('@openzeppelin/')) continue;
      sources[name] = { content: readFileSync(require.resolve(name), 'utf8') };
      todo.push(name);
    }
  }
  return {
    language: 'Solidity',
    sources,
    settings: {
      evmVersion: 'cancun',
      optimizer: { enabled: true, runs: 200 },
      outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object', 'evm.deployedBytecode.immutableReferences'] } },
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
    return { abi: c.abi, immutables: c.evm.deployedBytecode.immutableReferences ?? {}, initcode: hexToBytes(c.evm.bytecode.object), runtime: hexToBytes(c.evm.deployedBytecode.object), identifier: `${file}:${name}` };
  };
  const implementation = pick('QsAccountV2.sol', 'QsAccountV2');
  const at = (initcode) => getContractAddress({ opcode: 'CREATE2', from: CREATE2_DEPLOYER, salt: zeroHash, bytecode: toHex(initcode) });
  const factoryV2 = pick('QsAccountV2Factory.sol', 'QsAccountV2Factory');
  // the factory's constructor takes the implementation's address
  factoryV2.initcode = hexToBytes(concat([toHex(factoryV2.initcode), encodeAbiParameters([{ type: 'address' }], [at(implementation.initcode)])]).slice(2));
  const word = hexToBytes(encodeAbiParameters([{ type: 'address' }], [at(implementation.initcode)]).slice(2));
  // its only immutable is that address, written into the runtime code at deploy
  for (const refs of Object.values(factoryV2.immutables)) for (const { start } of refs) factoryV2.runtime.set(word, start);
  return (cache = {
    factory: pick('QsAccountFactory.sol', 'QsAccountFactory'),
    token: pick('QsDemoToken.sol', 'QsDemoToken'),
    account: pick('QsAccount.sol', 'QsAccount'),
    authenticator: pick('LeanSphincsAuthenticator.sol', 'LeanSphincsAuthenticator'),
    implementation,
    factoryV2,
  });
}

export function accountAddresses() {
  const built = buildAccount();
  const at = (initcode) => getContractAddress({ opcode: 'CREATE2', from: CREATE2_DEPLOYER, salt: zeroHash, bytecode: toHex(initcode) });
  const names = ['factory', 'token', 'authenticator', 'implementation', 'factoryV2'];
  return Object.fromEntries(names.map((n) => [n, at(built[n].initcode)]));
}

