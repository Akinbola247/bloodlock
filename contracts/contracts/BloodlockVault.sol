// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

interface IBloodToken {
    function mint(address to, euint64 amount) external returns (euint64);
    function confidentialTransfer(address to, euint64 amount) external returns (euint64);
    function confidentialTransferFrom(address from, address to, euint64 amount) external returns (euint64);
}

/// @dev the public getters of BloodlockLadder / BloodlockVersus (encrypted fields come back as their bytes32 handles)
interface IBloodlockGame {
    function matches(uint256 id)
        external
        view
        returns (uint8 status, uint8 floor, uint8 round, uint8 attacker, uint16 clashIndex, uint64 deadline, bool ranked, address winner, bytes32 po, bytes32 pd);

    function sides(uint256 id, uint256 side)
        external
        view
        returns (address player, uint8 fighter, uint16 hp, uint8 wins, uint8 commits, uint8 report, bool sealedIn, bytes32 rage, bytes32 style, bytes32 move, bytes32 bet);
}

/// @title BLOODLOCK vault: confidential rewards and sealed wagers in cBLOOD (ERC-7984)
/// @notice Reads results straight from the game contracts, so payouts follow the KMS-verified match outcome.
///  - Ranked rewards: winning a Ranked ladder floor or duel pays a public base plus an encrypted random bonus
///    (FHE.randEuint64): a loot roll nobody can see, or game, before it lands in the winner's encrypted balance.
///  - Sealed wagers (Versus): each fighter stakes a hidden amount. Neither learns the other's stake. The winner takes
///    twice the smaller stake; whatever was not matched goes back to whoever staked it. A stake larger than the
///    balance silently becomes 0 (ERC-7984), so a bluff costs nothing and reveals nothing.
contract BloodlockVault is ZamaEthereumConfig {
    uint8 private constant WAITING = 1;
    uint8 private constant ACTIVE = 2;
    uint8 private constant DONE = 4;

    IBloodToken public immutable token;
    IBloodlockGame public immutable ladder;
    IBloodlockGame public immutable versus;

    struct Wager {
        euint64[2] stake;
        bool[2] staked;
        bool settled;
    }

    mapping(address game => mapping(uint256 matchId => bool)) public rewarded;
    mapping(uint256 matchId => Wager) internal wagers;

    event Rewarded(address indexed game, uint256 indexed matchId, address indexed player, uint64 base, bytes32 amount);
    event Staked(uint256 indexed matchId, address indexed player, bytes32 stake);
    event Settled(uint256 indexed matchId, address indexed winner, bytes32 pot);

    error NoReward();
    error AlreadyDone();
    error WrongStatus();
    error NotYourMatch();

    constructor(address token_, address ladder_, address versus_) {
        token = IBloodToken(token_);
        ladder = IBloodlockGame(ladder_);
        versus = IBloodlockGame(versus_);
    }

    // ------------------------------------------------------------------ rewards

    /// @notice public part of a reward: ladder floors pay more the higher they are
    function baseReward(bool isVersus, uint8 floor) public pure returns (uint64) {
        return isVersus ? 30 : 10 + 10 * uint64(floor);
    }

    /// @notice claim the reward for a Ranked match you won (once per match; anyone may relay the call for you)
    function claimReward(bool isVersus, uint256 matchId) external returns (euint64 amount) {
        IBloodlockGame g = isVersus ? versus : ladder;
        (uint8 status, uint8 floor, , , , , bool ranked, address winner, , ) = g.matches(matchId);
        if (status != DONE || !ranked || winner != msg.sender) revert NoReward();
        if (rewarded[address(g)][matchId]) revert AlreadyDone();
        rewarded[address(g)][matchId] = true;

        uint64 base = baseReward(isVersus, floor);
        // the loot roll: 0..15 bonus, drawn as encrypted on-chain randomness
        amount = FHE.add(FHE.asEuint64(base), FHE.randEuint64(16));
        FHE.allowThis(amount);
        FHE.allow(amount, msg.sender); // only the winner can decrypt what this drop was worth
        FHE.allowTransient(amount, address(token));
        token.mint(msg.sender, amount);
        emit Rewarded(address(g), matchId, msg.sender, base, FHE.toBytes32(amount));
    }

    // ------------------------------------------------------------------ sealed wagers (Versus)

    /// @notice stake a hidden amount on your Versus match (lobby or fight). Needs `token.setOperator(vault, until)`.
    function stake(uint256 matchId, externalEuint64 encAmount, bytes calldata proof) external {
        (uint8 status, , , , , , , , , ) = versus.matches(matchId);
        if (status != WAITING && status != ACTIVE) revert WrongStatus();
        uint8 me = _sideOf(matchId, msg.sender);
        Wager storage w = wagers[matchId];
        if (w.staked[me]) revert AlreadyDone();

        euint64 asked = FHE.fromExternal(encAmount, proof);
        FHE.allowTransient(asked, address(token));
        // what actually moved: the stake, or 0 if the balance could not cover it (nobody learns which)
        euint64 got = token.confidentialTransferFrom(msg.sender, address(this), asked);
        FHE.allowThis(got);
        FHE.allow(got, msg.sender);
        w.stake[me] = got;
        w.staked[me] = true;
        emit Staked(matchId, msg.sender, FHE.toBytes32(got));
    }

    /// @notice pay out a finished Versus match: the winner takes 2 x min(stakes), unmatched stake goes home.
    ///         A draw, a cancelled lobby or a one-sided stake refunds everything. Anyone may call it.
    function settle(uint256 matchId) external {
        (uint8 status, , , , , , , address winner, , ) = versus.matches(matchId);
        if (status != DONE) revert WrongStatus();
        Wager storage w = wagers[matchId];
        if (w.settled || !(w.staked[0] || w.staked[1])) revert AlreadyDone();
        w.settled = true;
        (address p0, , , , , , , , , , ) = versus.sides(matchId, 0);
        (address p1, , , , , , , , , , ) = versus.sides(matchId, 1);

        if (winner == address(0) || !w.staked[0] || !w.staked[1]) {
            if (w.staked[0]) _pay(p0, w.stake[0]);
            if (w.staked[1]) _pay(p1, w.stake[1]);
            emit Settled(matchId, address(0), bytes32(0));
            return;
        }
        uint8 ws = winner == p0 ? 0 : 1;
        euint64 matched = FHE.min(w.stake[0], w.stake[1]);
        _pay(winner, FHE.add(w.stake[ws], matched)); // own stake back + the loser's matched part
        _pay(ws == 0 ? p1 : p0, FHE.sub(w.stake[1 - ws], matched)); // the loser's unmatched excess
        euint64 pot = FHE.add(matched, matched);
        FHE.allowThis(pot);
        FHE.allow(pot, p0);
        FHE.allow(pot, p1);
        emit Settled(matchId, winner, FHE.toBytes32(pot));
    }

    /// @notice the stake handles of a match (each one is decryptable only by the player who staked it)
    function stakeOf(uint256 matchId, uint8 side) external view returns (euint64, bool) {
        Wager storage w = wagers[matchId];
        return (w.stake[side], w.staked[side]);
    }

    function _pay(address to, euint64 amount) private {
        FHE.allowTransient(amount, address(token));
        token.confidentialTransfer(to, amount);
    }

    function _sideOf(uint256 matchId, address who) private view returns (uint8) {
        (address p0, , , , , , , , , , ) = versus.sides(matchId, 0);
        if (p0 == who) return 0;
        (address p1, , , , , , , , , , ) = versus.sides(matchId, 1);
        if (who != address(0) && p1 == who) return 1;
        revert NotYourMatch();
    }
}
