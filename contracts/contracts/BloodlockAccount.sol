// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title BLOODLOCK account — EIP-7702 delegate for gasless play
/// @notice A player's in-browser key (an ordinary EOA) delegates to this code with an EIP-7702 authorization.
///         The player then signs `Execute` batches (EIP-712) and any relayer may submit them and pay the gas.
///         Because the code runs *as the player's own address*, every game call still has msg.sender = player:
///         Zama encrypted inputs, ACL grants and user decryption work exactly as for a normal wallet.
/// @dev Storage lives in the EOA, so it is namespaced (ERC-7201) to stay clear of any future delegate.
///      Nonces are unordered (a bitmap of used ids), so a player can have several batches in flight and a
///      failed one never blocks the next. 256 nonces share one storage word: a client counting up inside a word
///      pays ~5k gas per batch for the nonce instead of ~22k for a fresh slot.
contract BloodlockAccount {
    struct Call {
        address to;
        bytes data;
    }

    bytes32 private constant CALL_TYPEHASH = keccak256("Call(address to,bytes data)");
    bytes32 private constant EXECUTE_TYPEHASH =
        keccak256("Execute(Call[] calls,uint256 nonce,uint256 deadline)Call(address to,bytes data)");
    bytes32 private constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 private constant NAME_HASH = keccak256("BloodlockAccount");
    bytes32 private constant VERSION_HASH = keccak256("1");
    /// @dev keccak256(abi.encode(uint256(keccak256("bloodlock.account.nonces")) - 1)) & ~bytes32(uint256(0xff))
    bytes32 private constant NONCES_SLOT = 0xbcdd0a93b5fc79fc8e5306077f4cefbb929d0b0e27cef0c56a9cdc288ae4f000;

    event Executed(uint256 indexed nonce, uint256 calls);

    error Expired();
    error BadSignature();
    error NonceUsed();

    /// @notice Run a batch of calls as this account. Callable by anyone holding the owner's signature
    ///         (the relayer), or by the owner itself without one.
    function execute(Call[] calldata calls, uint256 nonce, uint256 deadline, bytes calldata signature) external {
        if (block.timestamp > deadline) revert Expired();
        if (msg.sender != address(this)) {
            bytes32 digest = keccak256(abi.encodePacked("\x19\x01", domainSeparator(), _hashExecute(calls, nonce, deadline)));
            if (_recover(digest, signature) != address(this)) revert BadSignature();
        }
        _useNonce(nonce);
        for (uint256 i = 0; i < calls.length; i++) {
            (bool ok, bytes memory ret) = calls[i].to.call(calls[i].data);
            if (!ok) {
                // bubble the game contract's revert reason up to the relayer / client
                assembly {
                    revert(add(ret, 32), mload(ret))
                }
            }
        }
        emit Executed(nonce, calls.length);
    }

    function nonceUsed(uint256 nonce) public view returns (bool) {
        bytes32 slot = keccak256(abi.encode(nonce >> 8, NONCES_SLOT));
        uint256 word;
        assembly {
            word := sload(slot)
        }
        return word & (1 << (nonce & 0xff)) != 0;
    }

    function domainSeparator() public view returns (bytes32) {
        return keccak256(abi.encode(DOMAIN_TYPEHASH, NAME_HASH, VERSION_HASH, block.chainid, address(this)));
    }

    receive() external payable {}

    // ------------------------------------------------------------------ internals

    function _hashExecute(Call[] calldata calls, uint256 nonce, uint256 deadline) private pure returns (bytes32) {
        bytes32[] memory h = new bytes32[](calls.length);
        for (uint256 i = 0; i < calls.length; i++) {
            h[i] = keccak256(abi.encode(CALL_TYPEHASH, calls[i].to, keccak256(calls[i].data)));
        }
        return keccak256(abi.encode(EXECUTE_TYPEHASH, keccak256(abi.encodePacked(h)), nonce, deadline));
    }

    function _useNonce(uint256 nonce) private {
        bytes32 slot = keccak256(abi.encode(nonce >> 8, NONCES_SLOT));
        uint256 bit = 1 << (nonce & 0xff);
        uint256 word;
        assembly {
            word := sload(slot)
        }
        if (word & bit != 0) revert NonceUsed();
        assembly {
            sstore(slot, or(word, bit))
        }
    }

    function _recover(bytes32 digest, bytes calldata sig) private pure returns (address) {
        if (sig.length != 65) revert BadSignature();
        bytes32 r = bytes32(sig[0:32]);
        bytes32 s = bytes32(sig[32:64]);
        uint8 v = uint8(sig[64]);
        // reject malleable signatures (EIP-2)
        if (uint256(s) > 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0) revert BadSignature();
        address signer = ecrecover(digest, v, r, s);
        if (signer == address(0)) revert BadSignature();
        return signer;
    }
}
