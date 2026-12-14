import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

// sha256 of each upstream file at its pinned commit, fetched from GitHub on 2026-12-10.
const UPSTREAM = {
  'vectors/sphincs.py': 'c487aa67513c268fbb5a5c410f6e5f789845dc62272c87cb99c839badfc4a310', // ethereum/lean-sphincs@1758c48 evm/sphincs.py
  'vectors/sphincs160.py': 'b80cd4b8a990767db7bfa9fcf3c1fdc6f36070d5d39475e4860624407c115fa6', // @b8baf1b evm/sphincs.py, fetched 2026-12-14
  'contracts/LeanSphincs.sol': 'b81c98d5bfe1ce778a52485ce62ae4b9b3b777c2780b799d34b3892286e5fa32', // @1758c48 evm/src/LeanSphincs.sol
  'contracts/audited/LeanSphincs.sol': '14f995ed9b5671a00c65781442a3e3b9907699c2b613ade9083929585a9beff0', // @86b9b9b evm/src/LeanSphincs.sol
  'contracts/audited/LeanSphincs.deployed.hex': 'c7bdb6c3984bc1fd13bea6804a256d8cebafbc9d9d4d754156643d513aa827df', // lean-sphincs-audit@ad88c16
};

test.each(Object.entries(UPSTREAM))('%s is byte-identical to upstream', (file, sha) => {
  const bytes = readFileSync(new URL(`../../../${file}`, import.meta.url));
  expect(createHash('sha256').update(bytes).digest('hex')).toBe(sha);
});
