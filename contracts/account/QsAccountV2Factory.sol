// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {ERC1967Proxy} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";
import {ActorUpdate} from "./IAccountActors.sol";
import {QsAccountV2} from "./QsAccountV2.sol";

/// Deploys one QsAccountV2 proxy per (first rows, salt), at an address a wallet can compute from the key before the
/// account exists. Holds no storage.
contract QsAccountV2Factory {
    address public immutable implementation;

    constructor(address implementation_) {
        implementation = implementation_;
    }

    function createAccount(ActorUpdate[] calldata actors, uint256 salt) external returns (address account) {
        account = getAddress(actors, salt);
        if (account.code.length == 0) {
            new ERC1967Proxy{salt: _salt(actors, salt)}(implementation, abi.encodeCall(QsAccountV2.initialize, (actors)));
        }
    }

    function getAddress(ActorUpdate[] calldata actors, uint256 salt) public view returns (address) {
        bytes32 initcodeHash = keccak256(
            abi.encodePacked(type(ERC1967Proxy).creationCode, abi.encode(implementation, abi.encodeCall(QsAccountV2.initialize, (actors))))
        );
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), _salt(actors, salt), initcodeHash)))));
    }

    function _salt(ActorUpdate[] calldata actors, uint256 salt) private pure returns (bytes32) {
        return keccak256(abi.encode(actors, salt));
    }
}
