// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
import {BloodlockCore} from "./BloodlockCore.sol";
import {BloodlockRules, Side} from "./BloodlockRules.sol";

/// @title BLOODLOCK Ladder — solo run against FHE-random bosses
/// @notice 8 floors, each a best-of-3 match. The boss's Hidden Style, its secret styles, its counters and every
///         bet come from FHE.randEuint8: on-chain encrypted randomness that nobody (players, operator,
///         validators) can read until the post-match reveal. Win to climb; lose once and the run ends
///         (permadeath). The player reports its own brawl rounds; every Secret Commit is settled under FHE.
contract BloodlockLadder is BloodlockCore {
    uint8 internal constant TOP_FLOOR = 7; // floors 0..7, floor 7 is the final boss

    mapping(address => uint8) public ladderFloor; // current run floor
    mapping(address => uint8) public bestFloor; // highest floor cleared (1-based)
    mapping(address => uint32) public ladderClears; // full runs completed

    /// @notice Start (or continue) your ladder run.
    /// @param fighter roster id 0..3
    /// @param style your sealed Hidden Style (0..2)
    function startLadder(uint8 fighter, externalEuint8 style, bytes calldata proof) external returns (uint256 id) {
        id = _start(fighter, ladderFloor[msg.sender], true, style, proof);
    }

    /// @notice Practice (and the training room): an unranked match on any floor, with exactly the same on-chain
    ///         rules — FHE-random boss, sealed Commits, KMS-verified results, the full reveal — but it never
    ///         touches your ladder run or the leaderboard.
    function startPractice(uint8 fighter, uint8 floor, externalEuint8 style, bytes calldata proof) external returns (uint256 id) {
        if (floor > TOP_FLOOR) revert BadArg();
        id = _start(fighter, floor, false, style, proof);
    }

    function _start(uint8 fighter, uint8 floor, bool ranked, externalEuint8 style, bytes calldata proof) internal returns (uint256 id) {
        id = _newMatch(fighter, Status.ACTIVE, ranked);
        matches[id].floor = floor;
        BloodlockRules.initPlayer(sides[id][0], fighter, PLAYER_HP, style, proof);
        // boss: fighter cycles through the roster, HP grows each floor, style is FHE-random
        BloodlockRules.initBoss(sides[id][1], floor % ROSTER, uint16(60) + uint16(floor) * 15);
        emit MatchCreated(id, msg.sender, fighter, floor);
    }

    /// @notice Report how a brawl round ended (1 you won, 2 the boss won, 3 draw). Two round wins take the floor.
    function reportRound(uint256 id, uint8 result) external {
        if (matches[id].status != Status.ACTIVE) revert WrongStatus();
        _sideOf(id, msg.sender);
        _endRound(id, result);
    }

    /// @dev the boss seals right after the player: as attacker its secret style, as defender its counter
    function _afterSeal(uint256 id) internal override {
        Side storage boss = sides[id][1];
        BloodlockRules.sealBoss(boss);
        boss.sealedIn = true;
    }

    function _record(uint256 id, uint8 winnerSide) internal override {
        if (!matches[id].ranked) return; // Practice: nothing to record
        address p = sides[id][0].player;
        uint8 floor = matches[id].floor;
        if (winnerSide == 0) {
            if (floor + 1 > bestFloor[p]) bestFloor[p] = floor + 1;
            if (floor >= TOP_FLOOR) {
                ladderClears[p]++;
                ladderFloor[p] = 0; // run complete, start again
            } else {
                ladderFloor[p] = floor + 1;
            }
        } else {
            ladderFloor[p] = 0; // permadeath
        }
    }
}
