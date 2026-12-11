// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {QsAccount} from "./QsAccount.sol";

/// Deploys one QsAccount per leanSPHINCS public key, at an address known before it exists. Holds no storage.
contract QsAccountFactory {
    function createAccount(bytes32 P, bytes32 root) external returns (QsAccount) {
        address predicted = getAddress(P, root);
        if (predicted.code.length > 0) return QsAccount(payable(predicted));
        return new QsAccount{salt: bytes32(0)}(P, root);
    }

    function getAddress(bytes32 P, bytes32 root) public view returns (address) {
        bytes32 initcodeHash = keccak256(abi.encodePacked(type(QsAccount).creationCode, abi.encode(P, root)));
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), bytes32(0), initcodeHash)))));
    }
}
