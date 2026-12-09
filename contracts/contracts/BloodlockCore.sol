// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {euint8, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {BloodlockRules, Side, ClashRecord} from "./BloodlockRules.sol";

/// @title BLOODLOCK core — sealed Secret Commits and best-of-3 rounds
/// @notice A match is best of 3 rounds. The brawl runs in real time in the client and every few seconds each
///         player posts a batch of its moves to BloodlockMoveLog, hash-chained per player. The decisive moments
///         are **Secret Commits**: each fighter may launch 3 per match. The attacker seals a secret style
///         (STRIKE / GRAB / EVADE) and the defender seals a counter, each with a Rage bet (0-4). Everything is
///         resolved under FHE: nobody — not the opponent, not the operator, not a block explorer — sees a sealed
///         move. Only the outcome and the damage are made public. When the match ends every move, bet and
///         Hidden Style is made publicly decryptable so anyone can re-check every Commit (verifiable fairness).
///
/// Rules: see BloodlockRules (all computed under encryption). A defender who out-guesses the attacker
/// reverses the damage onto the attacker.
///
/// @dev Split into two deployments (Ladder / Versus) plus one shared library (BloodlockRules, every FHE
///      computation, called with DELEGATECALL) because Sepolia charges ~1,870 gas per byte of deployed code and
///      caps a transaction at ~16.7M gas. Players usually reach these contracts through their EIP-7702
///      BloodlockAccount and a sponsoring relayer, so msg.sender is always the player.
abstract contract BloodlockCore is ZamaEthereumConfig {
    enum Status {
        NONE,
        WAITING, // Versus lobby, waiting for an opponent
        ACTIVE, // fighting; a Secret Commit may be sealed
        RESOLVING, // Commit sealed, waiting for the public decryption proof
        DONE
    }

    struct Match {
        Status status;
        uint8 floor; // Ladder floor
        uint8 round; // rounds completed
        uint8 attacker; // side that launched the pending Secret Commit
        uint16 clashIndex;
        uint64 deadline; // Versus: unix time by which the other side must seal / report
        bool ranked; // false = Practice / Training: same on-chain rules, no ladder progress, no W/L, no leaderboard
        address winner;
        euint8 pendingOutcome;
        euint8 pendingDamage;
    }

    uint16 internal constant PLAYER_HP = 100;
    uint8 internal constant ROSTER = 4;
    uint8 internal constant COMMITS = 3; // Secret Commits per fighter per match
    uint8 internal constant ROUNDS_TO_WIN = 2;
    uint8 internal constant MAX_ROUNDS = 5; // drawn rounds can extend a match, never forever

    uint256 public matchCount;
    mapping(uint256 => Match) public matches;
    /// @notice sides(id, 0|1): player, fighter, hp, wins, commits, report, sealedIn, rage, style, move, bet
    ///         (rage/style/move/bet are encrypted handles: rage only its owner can decrypt)
    mapping(uint256 => Side[2]) public sides;
    /// @notice clashLog(id, i): every Secret Commit — sealed handles are publicly decryptable once the match is DONE
    mapping(uint256 => ClashRecord[]) public clashLog;
    mapping(address => uint256) public activeMatch; // 0 = none (the leaderboard lists players from BloodlockMoveLog)

    event MatchCreated(uint256 indexed matchId, address indexed p1, uint8 fighter, uint8 floor);
    event MatchJoined(uint256 indexed matchId, address indexed p2, uint8 fighter);
    event MoveSealed(uint256 indexed matchId, uint16 clashIndex, address indexed player, uint8 attacker);
    event ClashSealed(uint256 indexed matchId, uint16 clashIndex, uint8 attacker, bytes32 outcomeHandle, bytes32 damageHandle);
    event ClashResolved(uint256 indexed matchId, uint16 clashIndex, uint8 attacker, uint8 outcome, uint8 damage);
    event RoundEnded(uint256 indexed matchId, uint8 round, uint8 result, uint8 wins0, uint8 wins1);
    event MatchFinished(uint256 indexed matchId, address winner, uint8 rounds);

    error BadFighter();
    error NotYourMatch();
    error WrongStatus();
    error AlreadySealed();
    error AlreadyInMatch();
    error TooEarly();
    error NoCommitsLeft();
    error BadArg();

    // ------------------------------------------------------------------ hooks
    /// @dev called after a player seals (Ladder seals the boss here)
    function _afterSeal(uint256 id) internal virtual;

    /// @dev called once when a match ends; 0/1 = winning side, 2 = draw
    function _record(uint256 id, uint8 winnerSide) internal virtual;


    // ================================================================== the Secret Commit

    /// @notice Seal your part of a Secret Commit: the attacker seals its secret style, the defender its counter
    ///         (0 STRIKE, 1 GRAB, 2 EVADE), each with a Rage bet (0..4).
    /// @param attacker the side (0/1) that launched this Commit; both seals must name the same side
    function sealClash(uint256 id, uint8 attacker, externalEuint8 encMove, externalEuint8 encBet, bytes calldata proof) external {
        Match storage m = matches[id];
        if (m.status != Status.ACTIVE || attacker > 1) revert WrongStatus();
        uint8 me = _sideOf(id, msg.sender);
        Side storage s = sides[id][me];
        if (s.sealedIn) revert AlreadySealed();
        if (!sides[id][1 - me].sealedIn) {
            // first seal of this Commit fixes who launched it
            if (sides[id][attacker].commits >= COMMITS) revert NoCommitsLeft();
            m.attacker = attacker;
            m.deadline = uint64(block.timestamp) + 10 minutes;
        } else if (m.attacker != attacker) revert BadArg();

        BloodlockRules.sealMove(s, encMove, encBet, proof);
        s.sealedIn = true;
        emit MoveSealed(id, m.clashIndex, msg.sender, attacker);

        _afterSeal(id);
        if (sides[id][0].sealedIn && sides[id][1].sealedIn) _seal(id);
    }

    /// @notice Submit the public decryption of the sealed outcome (from the Zama relayer) to record it.
    ///         Anyone can call this; the KMS signatures make it impossible to fake.
    function resolveClash(uint256 id, uint8 outcome, uint8 damage, bytes calldata decryptionProof) external {
        Match storage m = matches[id];
        if (m.status != Status.RESOLVING) revert WrongStatus();
        BloodlockRules.checkResult(m.pendingOutcome, m.pendingDamage, outcome, damage, decryptionProof);

        ClashRecord storage rec = clashLog[id][clashLog[id].length - 1];
        rec.outcome = outcome;
        rec.damage = damage;
        emit ClashResolved(id, m.clashIndex, m.attacker, outcome, damage);
        m.clashIndex++;
        sides[id][0].sealedIn = false;
        sides[id][1].sealedIn = false;
        m.status = Status.ACTIVE;
    }

    // (rounds: `reportRound(id, result)` lives in Ladder / Versus — 1 = side 0 won, 2 = side 1 won, 3 = draw)

    /// @notice Give up the current match (counts as a loss; a Ranked forfeit ends the Ladder run).
    function forfeit(uint256 id) external {
        Status st = matches[id].status;
        if (st != Status.ACTIVE && st != Status.RESOLVING) revert WrongStatus();
        _finish(id, 1 - _sideOf(id, msg.sender));
    }

    // (views: matches / sides / clashLog are public — their getters return every handle; Sepolia size budget)

    // ================================================================== internals

    function _newMatch(uint8 fighter, Status st, bool ranked) internal returns (uint256 id) {
        if (fighter >= ROSTER) revert BadFighter();
        if (activeMatch[msg.sender] != 0) revert AlreadyInMatch();
        id = ++matchCount;
        matches[id].status = st;
        matches[id].ranked = ranked;
        activeMatch[msg.sender] = id;
    }

    function _seal(uint256 id) internal {
        Match storage m = matches[id];
        Side storage a = sides[id][0];
        Side storage b = sides[id][1];
        (euint8 outcome, euint8 dmg) = BloodlockRules.resolve(a, b);
        m.pendingOutcome = outcome;
        m.pendingDamage = dmg;
        m.status = Status.RESOLVING;
        sides[id][m.attacker].commits++;

        clashLog[id].push(ClashRecord(a.move, a.bet, b.move, b.bet, m.attacker, m.round, 0, 0));
        emit ClashSealed(id, m.clashIndex, m.attacker, euint8.unwrap(outcome), euint8.unwrap(dmg));
    }

    /// @param result 1 = side 0 won, 2 = side 1 won, 3 = draw
    function _endRound(uint256 id, uint8 result) internal {
        if (result == 0 || result > 3) revert BadArg();
        Match storage m = matches[id];
        Side storage a = sides[id][0];
        Side storage b = sides[id][1];
        a.report = 0;
        b.report = 0;
        if (result == 1) a.wins++;
        else if (result == 2) b.wins++;
        m.round++;
        emit RoundEnded(id, m.round, result, a.wins, b.wins);
        if (a.wins >= ROUNDS_TO_WIN) _finish(id, 0);
        else if (b.wins >= ROUNDS_TO_WIN) _finish(id, 1);
        else if (m.round >= MAX_ROUNDS) _finish(id, a.wins > b.wins ? 0 : (a.wins < b.wins ? 1 : 2));
    }

    /// @param winnerSide 0 or 1; 2 = draw
    function _finish(uint256 id, uint8 winnerSide) internal {
        Match storage m = matches[id];
        Side storage a = sides[id][0];
        Side storage b = sides[id][1];
        m.status = Status.DONE;
        m.winner = winnerSide == 0 ? a.player : (winnerSide == 1 ? b.player : address(0));
        _record(id, winnerSide);
        activeMatch[a.player] = 0;
        if (b.player != address(0)) activeMatch[b.player] = 0;

        // Verifiable fairness: every sealed move, bet and style is now publicly decryptable.
        BloodlockRules.reveal(clashLog[id], a, b);
        emit MatchFinished(id, m.winner, m.round);
    }

    function _sideOf(uint256 id, address who) internal view returns (uint8) {
        if (sides[id][0].player == who) return 0;
        if (who != address(0) && sides[id][1].player == who) return 1;
        revert NotYourMatch();
    }
}
