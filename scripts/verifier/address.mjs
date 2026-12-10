// The audited verifier's address via the CREATE2 deployer (0x4e59…956C) with a zero salt: the same on every chain
// that has the deployer. Run directly to print it.
import { pathToFileURL } from 'node:url';
import { getContractAddress, bytesToHex } from 'viem';
import { buildAudited } from './build.mjs';

export const CREATE2_DEPLOYER = '0x4e59b44847b379578588920cA78FbF26c0B4956C';
export const SALT = `0x${'00'.repeat(32)}`;

export function verifierAddress() {
  return getContractAddress({ opcode: 'CREATE2', from: CREATE2_DEPLOYER, salt: SALT, bytecode: bytesToHex(buildAudited().initcode) });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) console.log(verifierAddress());
