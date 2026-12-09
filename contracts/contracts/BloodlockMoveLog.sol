// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title BLOODLOCK move log — the brawl, written to the chain as it happens
/// @notice Every ~3 s each fighter posts the moves it just made (punches, kicks, powers, blocks, hits taken) as a
///         compact byte batch. Batches form a hash chain per (game, match, player): head = keccak(head, batch),
///         so the full fight can be replayed from the `Moves` events and checked against the final head.
///         The log is keyed by msg.sender, so nobody can write into another player's chain.
/// @dev Kept apart from the FHE game contracts so they stay inside Sepolia's code-size budget.
contract BloodlockMoveLog {
    struct Chain {
        bytes32 head;
        uint32 batches;
    }

    mapping(address game => mapping(uint256 matchId => mapping(address player => Chain))) public chains;
    uint256 public totalBatches;
    /// @notice everyone who has fought a Ranked match (the leaderboard reads stats for these from Ladder / Versus)
    address[] public players;
    mapping(address => bool) public known;

    event Moves(address indexed game, uint256 indexed matchId, address indexed player, uint32 seq, bytes32 head, bytes batch);

    function log(address game, uint256 matchId, bytes calldata batch) external {
        if (!known[msg.sender]) {
            known[msg.sender] = true;
            players.push(msg.sender);
        }
        Chain storage c = chains[game][matchId][msg.sender];
        c.head = keccak256(abi.encodePacked(c.head, batch));
        unchecked {
            c.batches++;
            totalBatches++;
        }
        emit Moves(game, matchId, msg.sender, c.batches, c.head, batch);
    }

    function playerCount() external view returns (uint256) {
        return players.length;
    }
}
