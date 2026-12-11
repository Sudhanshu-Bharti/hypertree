// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {PackedUserOperation} from "./PackedUserOperation.sol";

interface ILeanSphincsVerifier {
    function verify(bytes32 P, bytes32 root, bytes32 m0, bytes32 m1, bytes calldata sig) external pure returns (bool);
}

/// An ERC-4337 v0.7 account whose only owner is a leanSPHINCS public key. Testnet demo: the scheme is under audit.
/// It acts only on operations whose signature the audited verifier accepts over userOpHash || "QSA1".
contract QsAccount {
    address public constant ENTRY_POINT = 0x0000000071727De22E5E9d8BAf0edAc6f37da032;
    address public constant VERIFIER = 0xd89b7F9725fB8404b9125a89e54ED9B5D9de987c;
    uint256 private constant SIGNATURE_BYTES = 5646;
    /// The message's last 4 bytes, "QSA1", in the verifier's m1 word (high-order bytes).
    bytes32 private constant TAG = bytes32(bytes4("QSA1"));

    /// The public key: 18-byte P and 18-byte root, each left-aligned in a word, as the verifier takes them.
    bytes32 private immutable P;
    bytes32 private immutable ROOT;

    struct Call {
        address to;
        uint256 value;
        bytes data;
    }

    constructor(bytes32 P_, bytes32 root_) {
        P = P_;
        ROOT = root_;
    }

    modifier onlyEntryPoint() {
        require(msg.sender == ENTRY_POINT, "QsAccount: only EntryPoint");
        _;
    }

    receive() external payable {}

    function publicKey() external view returns (bytes32, bytes32) {
        return (P, ROOT);
    }

    /// Returns 0 for a valid signature and 1 otherwise. Never reverts on a bad signature: bundlers estimate gas with a
    /// placeholder one.
    function validateUserOp(PackedUserOperation calldata op, bytes32 userOpHash, uint256 missingAccountFunds)
        external
        onlyEntryPoint
        returns (uint256 validationData)
    {
        validationData = _signedByOwner(userOpHash, op.signature) ? 0 : 1;
        if (missingAccountFunds > 0) {
            (bool paid,) = payable(msg.sender).call{value: missingAccountFunds}("");
            paid; // the EntryPoint checks the deposit itself
        }
    }

    function execute(address to, uint256 value, bytes calldata data) external onlyEntryPoint {
        _call(to, value, data);
    }

    function executeBatch(Call[] calldata calls) external onlyEntryPoint {
        for (uint256 i; i < calls.length; ++i) {
            _call(calls[i].to, calls[i].value, calls[i].data);
        }
    }

    function _signedByOwner(bytes32 userOpHash, bytes calldata signature) private view returns (bool) {
        if (signature.length != SIGNATURE_BYTES) return false;
        (bool ok, bytes memory ret) =
            VERIFIER.staticcall(abi.encodeCall(ILeanSphincsVerifier.verify, (P, ROOT, userOpHash, TAG, signature)));
        return ok && ret.length == 32 && abi.decode(ret, (bool));
    }

    function _call(address to, uint256 value, bytes calldata data) private {
        (bool ok, bytes memory ret) = to.call{value: value}(data);
        if (!ok) {
            assembly ("memory-safe") {
                revert(add(ret, 32), mload(ret))
            }
        }
    }
}
