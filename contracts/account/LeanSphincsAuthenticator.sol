// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {IAuthenticator} from "./IAccountActors.sol";
import {ILeanSphincsVerifier} from "./QsAccount.sol";

/// leanSPHINCS as a PACE authenticator, by PACE's rule: `data` is the 36-byte public key (18-byte P, then 18-byte root)
/// followed by the 5,646-byte signature of the 36-byte message `hash || 0x00000000` (EIP-8141's message rule). The
/// actor id is keccak256 of the public key. It holds no storage; it asks the audited verifier.
contract LeanSphincsAuthenticator is IAuthenticator {
    address public constant VERIFIER = 0xd89b7F9725fB8404b9125a89e54ED9B5D9de987c;
    uint256 private constant DATA_BYTES = 36 + 5646;

    function authenticate(bytes32 hash, bytes calldata data) external view returns (bytes32) {
        if (data.length != DATA_BYTES) return 0;
        bytes32 P = bytes32(bytes18(data[:18]));
        bytes32 root = bytes32(bytes18(data[18:36]));
        // verify(P, root, m0, m1, sig): m0 is the hash, m1's first four bytes are the message's last four, here zero
        (bool ok, bytes memory ret) =
            VERIFIER.staticcall(abi.encodeCall(ILeanSphincsVerifier.verify, (P, root, hash, bytes32(0), data[36:])));
        return ok && ret.length == 32 && abi.decode(ret, (bool)) ? keccak256(data[:36]) : bytes32(0);
    }
}
