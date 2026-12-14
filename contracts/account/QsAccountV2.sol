// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {ActorConfig, ActorUpdate, IAccountActors, IAuthenticator} from "./IAccountActors.sol";
import {PackedUserOperation} from "./PackedUserOperation.sol";

/// An ERC-4337 v0.7 account behind an ERC-1967 proxy whose keys are PACE rows (IAccountActors), stored in PACE's
/// standard layout so any PACE wallet can read them and `migrate` can move the account to its code.
///   - Admin rows (scope 0) sign user operations and EIP-1271 messages. The account changes its keys and its code only
///     in calls to itself, which an admin signed.
///   - A non-secp256k1 admin key signs at most LIMIT operations: a stateless hash-based key has a signing limit.
///   - A recovery row (scope 1, any key type) can, after RECOVERY_DELAY, put a new admin in place of all the others.
///     Any admin can cancel in the meantime, so a broken recovery key alone can't take the account.
/// Testnet demo: leanSPHINCS is under audit.
contract QsAccountV2 is IAccountActors {
    address public constant ENTRY_POINT = 0x0000000071727De22E5E9d8BAf0edAc6f37da032;
    uint256 public constant LIMIT = 340_000;
    uint64 public constant RECOVERY_DELAY = 3 days;
    uint16 public constant RECOVERY_SCOPE = 1;
    address internal constant K1 = address(1);
    uint256 private constant HALF_ORDER = 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    /// PACE's standard row storage (ERC-7201 "accountactors.main"); also the id actorStorage() returns.
    bytes32 internal constant ACTORS_SLOT = 0xfd70d183c06ec19cf5ac007748af081ec4f312067fd78305f38f191183671200;
    /// keccak256(abi.encode(uint256(keccak256("quantumsign.uses")) - 1)) & ~bytes32(uint256(0xff))
    bytes32 internal constant USES_SLOT = 0x7603ddad4b83c33ed8f67fd3acd16fca59a5cbf8679526af67c172629a30cf00;
    /// keccak256(abi.encode(uint256(keccak256("quantumsign.account")) - 1)) & ~bytes32(uint256(0xff))
    bytes32 internal constant STATE_SLOT = 0xd408922bf43cdee77af47327c016b6317a0f12cdf0130afaa44c566067863100;
    /// ERC-1967 implementation slot.
    bytes32 internal constant IMPLEMENTATION_SLOT = 0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc;

    bytes32 internal constant MESSAGE_TYPEHASH = keccak256("QsAccountV2Message(address account,uint256 chainId,bytes32 hash)");
    bytes32 internal constant RECOVERY_TYPEHASH =
        keccak256("QsAccountV2Recovery(address account,uint256 chainId,bytes32 actorId,address authenticator,uint256 nonce)");

    /// @custom:storage-location erc7201:accountactors.main
    struct ActorsStorage {
        mapping(bytes32 actorId => ActorConfig) actors;
        uint128 admins;
        uint128 total;
    }

    /// @custom:storage-location erc7201:quantumsign.account
    struct State {
        bytes32[] adminIds; // every admin row, so recovery can remove them all
        mapping(bytes32 actorId => uint256) adminPosition; // index + 1 in adminIds
        uint256 recoveryNonce;
        bytes32 pendingActorId;
        address pendingAuthenticator;
        uint64 readyAt;
        bytes32 guardianId; // the recovery row that started it, which must still be one when it finishes
    }

    struct Call {
        address to;
        uint256 value;
        bytes data;
    }

    event RecoveryStarted(bytes32 indexed actorId, address indexed authenticator, uint64 readyAt);
    event RecoveryCancelled();
    event Upgraded(address indexed implementation);

    error OnlySelf();
    error OnlyEntryPoint();
    error NotInitializer();
    error AlreadySetUp();
    error NoActorId();
    error NoAdminLeft();
    error IncompleteActorList();
    error NotRecoveryKey();
    error NoRecovery();
    error TooEarly();
    error BadCode();

    modifier onlySelf() {
        if (msg.sender != address(this)) revert OnlySelf();
        _;
    }

    receive() external payable {}

    /// The first rows, once, as the proxy is made: a contract under construction has no code yet.
    function initialize(ActorUpdate[] calldata actors) external {
        if (address(this).code.length != 0) revert NotInitializer();
        if (_actors().admins != 0) revert AlreadySetUp();
        _setActors(actors);
    }

    // ---- ERC-4337 ----

    /// 0 when an admin within its limit signed `userOpHash`, 1 otherwise. It never reverts on a bad signature, since
    /// bundlers estimate gas with a placeholder one.
    function validateUserOp(PackedUserOperation calldata op, bytes32 userOpHash, uint256 missingAccountFunds)
        external
        returns (uint256 validationData)
    {
        if (msg.sender != ENTRY_POINT) revert OnlyEntryPoint();
        (bytes32 id, ActorConfig memory row) = _signer(userOpHash, op.signature);
        if (_isAdmin(row) && _withinLimit(id, row)) {
            if (row.authenticator != K1) _uses()[id] += 1;
        } else {
            validationData = 1;
        }
        if (missingAccountFunds > 0) {
            (bool paid,) = payable(msg.sender).call{value: missingAccountFunds}("");
            paid; // the EntryPoint checks the deposit itself
        }
    }

    function execute(address to, uint256 value, bytes calldata data) external {
        _onlyEntryPointOrSelf();
        _call(to, value, data);
    }

    function executeBatch(Call[] calldata calls) external {
        _onlyEntryPointOrSelf();
        for (uint256 i; i < calls.length; ++i) {
            _call(calls[i].to, calls[i].value, calls[i].data);
        }
    }

    /// How many operations this key has signed through the account.
    function uses(bytes32 actorId) external view returns (uint256) {
        return _uses()[actorId];
    }

    // ---- EIP-1271 ----

    /// Valid when an admin within its limit signed replaySafeHash(hash): binding the account and the chain, so an app
    /// can't pass off a user operation hash as a message.
    function isValidSignature(bytes32 hash, bytes calldata signature) external view returns (bytes4) {
        (bytes32 id, ActorConfig memory row) = _signer(replaySafeHash(hash), signature);
        return _isAdmin(row) && _withinLimit(id, row) ? bytes4(0x1626ba7e) : bytes4(0xffffffff);
    }

    function replaySafeHash(bytes32 hash) public view returns (bytes32) {
        return keccak256(abi.encode(MESSAGE_TYPEHASH, address(this), block.chainid, hash));
    }

    // ---- recovery ----

    function recoveryHash(bytes32 actorId, address authenticator) public view returns (bytes32) {
        return keccak256(abi.encode(RECOVERY_TYPEHASH, address(this), block.chainid, actorId, authenticator, _state().recoveryNonce));
    }

    /// Anyone may submit it; a recovery row must have signed recoveryHash for the new admin.
    function startRecovery(bytes32 actorId, address authenticator, bytes calldata signature) external {
        if (actorId == 0 || authenticator == address(0)) revert NoActorId();
        (bytes32 guardianId, ActorConfig memory row) = _signer(recoveryHash(actorId, authenticator), signature);
        if (!_isGuardian(row)) revert NotRecoveryKey();
        State storage $ = _state();
        $.guardianId = guardianId;
        $.recoveryNonce += 1;
        uint64 readyAt = uint64(block.timestamp) + RECOVERY_DELAY;
        ($.pendingActorId, $.pendingAuthenticator, $.readyAt) = (actorId, authenticator, readyAt);
        emit RecoveryStarted(actorId, authenticator, readyAt);
    }

    /// Anyone may call it once the delay has passed: the new admin replaces every admin. Other rows stay.
    function finishRecovery() external {
        State storage $ = _state();
        if ($.readyAt == 0) revert NoRecovery();
        if (block.timestamp < $.readyAt) revert TooEarly();
        if (!_isGuardian(_actors().actors[$.guardianId])) revert NotRecoveryKey();
        bytes32 newId = $.pendingActorId;
        ActorUpdate[] memory updates = new ActorUpdate[]($.adminIds.length + 1);
        updates[0] = ActorUpdate(newId, ActorConfig($.pendingAuthenticator, 0));
        uint256 n = 1;
        for (uint256 i; i < $.adminIds.length; ++i) {
            if ($.adminIds[i] != newId) updates[n++] = ActorUpdate($.adminIds[i], ActorConfig(address(0), 0));
        }
        assembly ("memory-safe") {
            mstore(updates, n)
        }
        _clearRecovery();
        _setActors(updates);
    }

    function cancelRecovery() external onlySelf {
        if (_state().readyAt == 0) revert NoRecovery();
        _clearRecovery();
        emit RecoveryCancelled();
    }

    function pendingRecovery() external view returns (bytes32, address, uint64) {
        State storage $ = _state();
        return ($.pendingActorId, $.pendingAuthenticator, $.readyAt);
    }

    // ---- IAccountActors ----

    function getActorConfig(bytes32 actorId) external view returns (ActorConfig memory) {
        return _actors().actors[actorId];
    }

    function getSignerConfig(bytes32 hash, bytes calldata signature) external view returns (ActorConfig memory row) {
        (, row) = _signer(hash, signature);
    }

    function setActors(ActorUpdate[] calldata updates) external onlySelf {
        _setActors(updates);
    }

    function actorStorage() external pure returns (bytes32) {
        return ACTORS_SLOT;
    }

    /// PACE's code change, for an ERC-1967 proxy: rows are copied when the new code stores them another way.
    function migrate(address newCode, bytes32[] calldata actorIds, bytes calldata setup) external onlySelf {
        if (newCode.code.length == 0 || _isDelegation(newCode) || !_reportsActors(newCode)) revert BadCode();
        if (IAccountActors(newCode).actorStorage() != ACTORS_SLOT) {
            ActorUpdate[] memory rows = _takeActors(actorIds);
            _delegate(newCode, abi.encodeCall(IAccountActors.setActors, (rows)));
        }
        if (setup.length != 0) _delegate(newCode, setup);
        assembly ("memory-safe") {
            sstore(IMPLEMENTATION_SLOT, newCode)
        }
        emit Upgraded(newCode);
    }

    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == type(IAccountActors).interfaceId || id == 0x01ffc9a7; // ERC-165
    }

    // ---- internals ----

    /// PACE rule 1: signature = authenticator (20 bytes) || data. The row counts only if it names that authenticator.
    function _signer(bytes32 hash, bytes calldata signature) internal view returns (bytes32 id, ActorConfig memory row) {
        if (signature.length < 20) return (0, row);
        address authenticator = address(bytes20(signature[:20]));
        if (authenticator == K1) {
            id = _recover(hash, signature[20:]);
        } else {
            (bool ok, bytes memory ret) =
                authenticator.staticcall(abi.encodeCall(IAuthenticator.authenticate, (hash, signature[20:])));
            if (ok && ret.length == 32) id = abi.decode(ret, (bytes32));
        }
        if (id == 0) return (0, row);
        ActorConfig memory stored = _actors().actors[id];
        if (stored.authenticator == authenticator) row = stored;
    }

    function _recover(bytes32 hash, bytes calldata sig) private pure returns (bytes32) {
        if (sig.length != 65 || uint256(bytes32(sig[32:64])) > HALF_ORDER) return 0;
        return bytes32(uint256(uint160(ecrecover(hash, uint8(sig[64]), bytes32(sig[:32]), bytes32(sig[32:64])))));
    }

    function _isAdmin(ActorConfig memory row) private pure returns (bool) {
        return row.authenticator != address(0) && row.scope == 0;
    }

    /// Recovery is an ECDSA row's job: a hash-based key would spend its signing limit uncounted here.
    function _isGuardian(ActorConfig memory row) private pure returns (bool) {
        return row.authenticator == K1 && row.scope == RECOVERY_SCOPE;
    }

    function _withinLimit(bytes32 id, ActorConfig memory row) private view returns (bool) {
        return row.authenticator == K1 || _uses()[id] < LIMIT;
    }

    /// Writes rows, keeps PACE's counts and our list of admins. The last admin stays.
    function _setActors(ActorUpdate[] memory updates) internal {
        ActorsStorage storage $ = _actors();
        (uint256 admins, uint256 total) = ($.admins, $.total);
        for (uint256 i; i < updates.length; ++i) {
            bytes32 id = updates[i].actorId;
            ActorConfig memory config = updates[i].config;
            if (id == 0) revert NoActorId();
            ActorConfig memory old = $.actors[id];
            if (old.authenticator != address(0)) --total;
            if (config.authenticator != address(0)) ++total;
            bool wasAdmin = _isAdmin(old);
            bool isAdmin = _isAdmin(config);
            if (wasAdmin && !isAdmin) {
                --admins;
                _dropAdmin(id);
            } else if (isAdmin && !wasAdmin) {
                ++admins;
                _state().adminIds.push(id);
                _state().adminPosition[id] = _state().adminIds.length;
            }
            $.actors[id] = config;
            emit ActorSet(id, config.authenticator, config.scope);
        }
        if (admins == 0) revert NoAdminLeft();
        ($.admins, $.total) = (uint128(admins), uint128(total));
    }

    function _dropAdmin(bytes32 id) private {
        State storage $ = _state();
        uint256 position = $.adminPosition[id];
        bytes32 last = $.adminIds[$.adminIds.length - 1];
        $.adminIds[position - 1] = last;
        $.adminPosition[last] = position;
        $.adminIds.pop();
        delete $.adminPosition[id];
    }

    /// Every row, deleted here and returned, for code that stores rows another way. `actorIds` names each row once,
    /// in rising order.
    function _takeActors(bytes32[] calldata actorIds) private returns (ActorUpdate[] memory rows) {
        ActorsStorage storage $ = _actors();
        if (actorIds.length != $.total) revert IncompleteActorList();
        rows = new ActorUpdate[](actorIds.length);
        bytes32 last;
        for (uint256 i; i < actorIds.length; ++i) {
            bytes32 id = actorIds[i];
            ActorConfig memory row = $.actors[id];
            if (id <= last || row.authenticator == address(0)) revert IncompleteActorList();
            rows[i] = ActorUpdate(id, row);
            delete $.actors[id];
            last = id;
        }
        ($.admins, $.total) = (0, 0);
        State storage s = _state();
        for (uint256 i; i < s.adminIds.length; ++i) delete s.adminPosition[s.adminIds[i]];
        delete s.adminIds;
    }

    function _clearRecovery() private {
        State storage $ = _state();
        ($.pendingActorId, $.pendingAuthenticator, $.readyAt, $.guardianId) = (0, address(0), 0, 0);
    }

    function _reportsActors(address code) private view returns (bool) {
        (bool ok, bytes memory ret) =
            code.staticcall(abi.encodeWithSelector(0x01ffc9a7, type(IAccountActors).interfaceId));
        return ok && ret.length == 32 && abi.decode(ret, (bool));
    }

    /// An EIP-7702 delegation designator (0xef0100 || address) is not code to run.
    function _isDelegation(address code) private view returns (bool) {
        bytes3 prefix;
        assembly ("memory-safe") {
            extcodecopy(code, 0, 0, 3)
            prefix := mload(0)
        }
        return code.code.length == 23 && prefix == 0xef0100;
    }

    function _delegate(address code, bytes memory data) private {
        (bool ok, bytes memory ret) = code.delegatecall(data);
        if (!ok) {
            assembly ("memory-safe") {
                revert(add(ret, 32), mload(ret))
            }
        }
    }

    function _onlyEntryPointOrSelf() private view {
        if (msg.sender != ENTRY_POINT && msg.sender != address(this)) revert OnlyEntryPoint();
    }

    function _call(address to, uint256 value, bytes calldata data) private {
        (bool ok, bytes memory ret) = to.call{value: value}(data);
        if (!ok) {
            assembly ("memory-safe") {
                revert(add(ret, 32), mload(ret))
            }
        }
    }

    function _actors() private pure returns (ActorsStorage storage $) {
        assembly ("memory-safe") {
            $.slot := ACTORS_SLOT
        }
    }

    function _state() private pure returns (State storage $) {
        assembly ("memory-safe") {
            $.slot := STATE_SLOT
        }
    }

    function _uses() private pure returns (mapping(bytes32 => uint256) storage $) {
        assembly ("memory-safe") {
            $.slot := USES_SLOT
        }
    }
}
