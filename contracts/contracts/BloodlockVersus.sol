// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
import {BloodlockCore} from "./BloodlockCore.sol";
import {BloodlockRules, Side} from "./BloodlockRules.sol";

/// @title BLOODLOCK Versus — 1v1 sealed-move duels
/// @notice Two players, best of 3 rounds, 3 Secret Commits each. Neither can see the other's move, bet, Rage or
///         Hidden Style. Round results count only when both players report the same result. If one side stalls
///         after the other has sealed or reported, the honest side can claim the win.
contract BloodlockVersus is BloodlockCore {
    uint64 internal constant TIMEOUT = 10 minutes;

    mapping(address => uint32) public pvpWins;
    mapping(address => uint32) public pvpLosses;

    /// @notice Open a lobby. Share the match id with your opponent.
    /// @param ranked true: the result counts for W/L and the leaderboard; false: a Practice duel with the same rules
    function createPvp(uint8 fighter, bool ranked, externalEuint8 style, bytes calldata proof) external returns (uint256 id) {
        id = _newMatch(fighter, Status.WAITING, ranked);
        BloodlockRules.initPlayer(sides[id][0], fighter, PLAYER_HP, style, proof);
        emit MatchCreated(id, msg.sender, fighter, 0);
    }

    function joinPvp(uint256 id, uint8 fighter, externalEuint8 style, bytes calldata proof) external {
        Match storage m = matches[id];
        if (m.status != Status.WAITING) revert WrongStatus();
        if (sides[id][0].player == msg.sender) revert NotYourMatch();
        if (fighter >= ROSTER) revert BadFighter();
        if (activeMatch[msg.sender] != 0) revert AlreadyInMatch();
        BloodlockRules.initPlayer(sides[id][1], fighter, PLAYER_HP, style, proof);
        m.status = Status.ACTIVE;
        m.deadline = uint64(block.timestamp) + TIMEOUT;
        activeMatch[msg.sender] = id;
        emit MatchJoined(id, msg.sender, fighter);
    }

    /// @notice Leave a lobby nobody joined yet.
    function cancelPvp(uint256 id) external {
        Match storage m = matches[id];
        if (m.status != Status.WAITING) revert WrongStatus();
        if (sides[id][0].player != msg.sender) revert NotYourMatch();
        m.status = Status.DONE;
        activeMatch[msg.sender] = 0;
        emit MatchFinished(id, address(0), 0);
    }

    /// @notice If you sealed (or reported a round) and your opponent did not within the timeout, you win.
    function claimTimeout(uint256 id) external {
        Match storage m = matches[id];
        if (m.status != Status.ACTIVE) revert WrongStatus();
        if (block.timestamp <= m.deadline) revert TooEarly();
        uint8 me = _sideOf(id, msg.sender);
        Side storage mine = sides[id][me];
        Side storage theirs = sides[id][1 - me];
        bool stalledSeal = mine.sealedIn && !theirs.sealedIn;
        bool stalledReport = mine.report != 0 && theirs.report == 0;
        if (!stalledSeal && !stalledReport) revert WrongStatus();
        _finish(id, me);
    }

    /// @notice Report how a brawl round ended: 1 = side 0 won, 2 = side 1 won, 3 = draw (equal health on time-out).
    ///         The round counts when both players report; if the reports disagree the round is void (a draw).
    function reportRound(uint256 id, uint8 result) external {
        Match storage m = matches[id];
        if (m.status != Status.ACTIVE) revert WrongStatus();
        uint8 me = _sideOf(id, msg.sender);
        Side storage s = sides[id][me];
        if (s.report != 0) revert AlreadySealed();
        s.report = result;
        uint8 other = sides[id][1 - me].report;
        if (other == 0) m.deadline = uint64(block.timestamp) + TIMEOUT;
        else _endRound(id, other == result ? result : 3);
    }

    function _afterSeal(uint256) internal pure override {}

    function _record(uint256 id, uint8 winnerSide) internal override {
        if (winnerSide > 1 || !matches[id].ranked) return;
        pvpWins[sides[id][winnerSide].player]++;
        pvpLosses[sides[id][1 - winnerSide].player]++;
    }
}
