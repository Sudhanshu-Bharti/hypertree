// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

/// The ERC-4337 v0.7 user operation, as EntryPoint 0x0000000071727De22E5E9d8BAf0edAc6f37da032 passes it.
struct PackedUserOperation {
    address sender;
    uint256 nonce;
    bytes initCode;
    bytes callData;
    bytes32 accountGasLimits;
    uint256 preVerificationGas;
    bytes32 gasFees;
    bytes paymasterAndData;
    bytes signature;
}
