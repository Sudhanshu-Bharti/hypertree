# Audited verifier: provenance

- `LeanSphincs.sol`: `ethereum/lean-sphincs` `evm/src/LeanSphincs.sol` @ `86b9b9b59cb34ffb167fa28fb883d322c7a8bb67`, unmodified (MIT OR Apache-2.0, see `../LICENSE-MIT`).
  The only difference from `../LeanSphincs.sol` (@ `1758c48`) is the pragma: `^0.8.24` vs `0.8.39`.
- `LeanSphincs.deployed.hex`: `lfglabs-dev/lean-sphincs-audit` `artifacts/LeanSphincs.deployed.hex` @ `ad88c16741668e0a5c5049643b4dba07e5785800`,
  the runtime bytecode that repo formally verifies against the Lean spec. It is solc 0.8.33 output of the file above.
- Build settings: solc 0.8.33, `viaIR: true`, optimizer on with 1,000,000 runs, `evmVersion: cancun`, source unit `LeanSphincs.sol`.
  `scripts/verifier/build.mjs` reproduces it and refuses to continue on any byte difference.
- CREATE2 deployer `0x4e59b44847b379578588920cA78FbF26c0B4956C`, salt 0 → `0xd89b7F9725fB8404b9125a89e54ED9B5D9de987c` on every chain.
