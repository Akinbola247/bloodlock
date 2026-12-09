// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint8, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";

/// @notice one fighter in a match (shared by Core and the rules library)
struct Side {
    address player; // address(0) for the Ladder boss
    uint8 fighter; // roster id 0..3
    uint16 hp; // round health (the boss scales with the floor)
    uint8 wins; // rounds won
    uint8 commits; // Secret Commits launched
    uint8 report; // pending round report: 0 none, 1 side 0 won, 2 side 1 won, 3 draw
    bool sealedIn;
    euint8 rage; // private to its owner
    euint8 style; // Hidden Style, sealed at match start
    euint8 move; // pending sealed move
    euint8 bet; // pending sealed bet (already clamped)
}

/// @notice one Secret Commit; the sealed handles become publicly decryptable when the match ends
struct ClashRecord {
    euint8 move1;
    euint8 bet1;
    euint8 move2;
    euint8 bet2;
    uint8 attacker;
    uint8 round;
    uint8 outcome; // 0 draw, 1 side-2 won, 2 side-1 won
    uint8 damage;
}

/// @title BLOODLOCK rules — every encrypted computation of the game, in one shared library
/// @notice Deployed once and called with DELEGATECALL by BloodlockLadder and BloodlockVersus, so it runs in
///         the game contract's own storage and address: FHE ACL grants (allowThis), input proofs (bound to the
///         game contract and msg.sender) and the Zama coprocessor config all behave exactly as if the code were
///         inlined. It exists because Sepolia prices deployed code at ~1,870 gas/byte with a 16.7M gas cap per
///         transaction: every FHE operation compiles into its own call routine, and keeping them here (once)
///         lets both game contracts fit.
///
/// Rules (all under encryption):
///   STRIKE(0) beats GRAB(1), GRAB beats EVADE(2), EVADE beats STRIKE.
///   outcome = (move1 + 3 - move2) % 3 -> 0 draw, 2 side-1 wins, 1 side-2 wins (side 1 = sides[0]).
///   bet is clamped to min(bet, 4, rage). Both sides pay their bet from Rage.
///   damage to the loser = 10 + 8 * winnerBet, +50% if the winner's move equals their sealed Hidden Style.
///   Rage refills +1 per Commit, +1 more for the winner, max 8.
library BloodlockRules {
    uint8 internal constant START_RAGE = 4;
    uint8 internal constant MAX_RAGE = 8;
    uint8 internal constant MAX_BET = 4;

    /// @notice a player's side at match start: Rage 4 and its Hidden Style from an encrypted input
    function initPlayer(Side storage s, uint8 fighter, uint16 hp, externalEuint8 style, bytes calldata proof) external {
        _init(s, msg.sender, fighter, hp, _clean(FHE.fromExternal(style, proof)));
    }

    /// @notice the Ladder boss: its Hidden Style is FHE-random — nobody can know it
    function initBoss(Side storage s, uint8 fighter, uint16 hp) external {
        _init(s, address(0), fighter, hp, FHE.rem(FHE.randEuint8(), 3));
    }

    /// @notice seal the caller's style + Rage bet for a Secret Commit (any style > 2 becomes STRIKE)
    function sealMove(Side storage s, externalEuint8 encMove, externalEuint8 encBet, bytes calldata proof) external {
        s.move = _clean(FHE.fromExternal(encMove, proof));
        euint8 bet = FHE.min(FHE.fromExternal(encBet, proof), FHE.asEuint8(MAX_BET));
        s.bet = FHE.min(bet, s.rage); // cannot bet Rage you do not have
        FHE.allowThis(s.move);
        FHE.allowThis(s.bet);
        FHE.allow(s.move, msg.sender);
        FHE.allow(s.bet, msg.sender);
    }

    /// @notice the boss seals with on-chain encrypted randomness (style and bet)
    function sealBoss(Side storage boss) external {
        boss.move = FHE.rem(FHE.randEuint8(), 3);
        boss.bet = FHE.min(FHE.rem(FHE.randEuint8(), MAX_BET + 1), boss.rage);
        FHE.allowThis(boss.move);
        FHE.allowThis(boss.bet);
    }

    /// @notice resolve a sealed Commit under FHE: outcome + damage become publicly decryptable, Rage stays private
    function resolve(Side storage a, Side storage b) external returns (euint8 outcome, euint8 dmg) {
        // outcome: 0 draw, 1 side-2 wins, 2 side-1 wins
        outcome = FHE.rem(FHE.sub(FHE.add(a.move, 3), b.move), 3);
        ebool aWins = FHE.eq(outcome, 2);
        ebool bWins = FHE.eq(outcome, 1);

        dmg = FHE.add(FHE.mul(FHE.select(aWins, a.bet, b.bet), 8), 10);
        ebool styleHit = FHE.select(aWins, FHE.eq(a.move, a.style), FHE.eq(b.move, b.style));
        euint8 zero = FHE.asEuint8(0);
        dmg = FHE.add(dmg, FHE.select(styleHit, FHE.div(dmg, 2), zero));
        dmg = FHE.select(FHE.eq(outcome, 0), zero, dmg);

        a.rage = _rage(a.rage, a.bet, aWins);
        b.rage = _rage(b.rage, b.bet, bWins);
        FHE.allowThis(a.rage);
        FHE.allowThis(b.rage);
        if (a.player != address(0)) FHE.allow(a.rage, a.player);
        if (b.player != address(0)) FHE.allow(b.rage, b.player);

        FHE.allowThis(outcome);
        FHE.allowThis(dmg);
        FHE.makePubliclyDecryptable(outcome);
        FHE.makePubliclyDecryptable(dmg);
    }

    /// @notice verify the KMS-signed public decryption of (outcome, damage); reverts if forged
    function checkResult(euint8 outcome, euint8 dmg, uint8 clearOutcome, uint8 clearDamage, bytes calldata proof) external {
        bytes32[] memory handles = new bytes32[](2);
        handles[0] = FHE.toBytes32(outcome);
        handles[1] = FHE.toBytes32(dmg);
        FHE.checkSignatures(handles, abi.encode(clearOutcome, clearDamage), proof);
    }

    /// @notice verifiable fairness: every sealed move, bet and Hidden Style of the match becomes public
    function reveal(ClashRecord[] storage log, Side storage a, Side storage b) external {
        for (uint256 i = 0; i < log.length; i++) {
            FHE.makePubliclyDecryptable(log[i].move1);
            FHE.makePubliclyDecryptable(log[i].bet1);
            FHE.makePubliclyDecryptable(log[i].move2);
            FHE.makePubliclyDecryptable(log[i].bet2);
        }
        if (FHE.isInitialized(a.style)) FHE.makePubliclyDecryptable(a.style);
        if (FHE.isInitialized(b.style)) FHE.makePubliclyDecryptable(b.style);
    }

    // ------------------------------------------------------------------ internals

    function _init(Side storage s, address player, uint8 fighter, uint16 hp, euint8 style) private {
        s.player = player;
        s.fighter = fighter;
        s.hp = hp;
        s.rage = FHE.asEuint8(START_RAGE);
        s.style = style;
        FHE.allowThis(s.rage);
        FHE.allowThis(s.style);
        if (player != address(0)) {
            FHE.allow(s.rage, player);
            FHE.allow(s.style, player);
        }
    }

    function _clean(euint8 v) private returns (euint8) {
        return FHE.select(FHE.le(v, 2), v, FHE.asEuint8(0));
    }

    function _rage(euint8 rage, euint8 bet, ebool won) private returns (euint8) {
        // bet <= rage, so this never underflows: rage - bet + 1 + won
        euint8 r = FHE.add(FHE.sub(rage, bet), FHE.select(won, FHE.asEuint8(2), FHE.asEuint8(1)));
        return FHE.min(r, FHE.asEuint8(MAX_RAGE));
    }
}
