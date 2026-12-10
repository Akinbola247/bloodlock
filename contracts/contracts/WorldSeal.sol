// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, ebool, euint8, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {WorldRules, IWorldToken} from "./WorldRules.sol";

/// @title BLOODLOCK: AFTER DARK, the second half of the world's FHE work (randomness, reveals, KMS proofs, prizes).
///        External library, DELEGATECALL: runs in BloodlockWorld's context. Split from WorldRules for the Sepolia
///        contract-size budget.
library WorldSeal {
    function publish(euint8 v) external returns (bytes32) {
        FHE.makePubliclyDecryptable(v);
        return FHE.toBytes32(v);
    }

    /// @notice open one of my flags (found / cracked) to the KMS so a claim can be proven
    function ask(ebool flag) external {
        FHE.makePubliclyDecryptable(flag);
    }

    /// @notice check the KMS-signed decryption of a flag; the flag must be true
    function proven(ebool flag, bool clear, bytes calldata proof) external returns (bool) {
        bytes32[] memory h = new bytes32[](1);
        h[0] = FHE.toBytes32(flag);
        FHE.checkSignatures(h, abi.encode(clear), proof);
        return clear;
    }

    /// @notice mint base + an encrypted random bonus below `bound` (a power of 2; 0 = no bonus)
    function prize(address token, address to, uint64 base, uint64 bound) external returns (bytes32) {
        euint64 amount = bound == 0 ? FHE.asEuint64(base) : FHE.add(FHE.asEuint64(base), FHE.randEuint64(bound));
        FHE.allowThis(amount);
        FHE.allow(amount, to);
        FHE.allowTransient(amount, token);
        IWorldToken(token).mint(to, amount);
        return FHE.toBytes32(amount);
    }

    /// @notice a fresh encrypted treasure spot on a w x h grid (powers of 2)
    function hide(uint8 w, uint8 h) external returns (euint8 x, euint8 y) {
        x = FHE.randEuint8(w);
        y = FHE.randEuint8(h);
        FHE.allowThis(x);
        FHE.allowThis(y);
    }

    /// @notice a fresh 4-digit Lock code, digits 0-7; with `reveal`, the old code is opened to everyone first
    function reset(WorldRules.Code storage k, bool reveal) external returns (bytes32[4] memory old) {
        if (reveal) {
            old = [_open(k.a), _open(k.b), _open(k.c), _open(k.d)];
        }
        k.a = _digit();
        k.b = _digit();
        k.c = _digit();
        k.d = _digit();
    }

    function _open(euint8 v) private returns (bytes32) {
        FHE.makePubliclyDecryptable(v);
        return FHE.toBytes32(v);
    }

    function _digit() private returns (euint8 v) {
        v = FHE.randEuint8(8);
        FHE.allowThis(v);
    }

}
