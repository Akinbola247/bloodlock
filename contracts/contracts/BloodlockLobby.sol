// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title BLOODLOCK lobby: fighter names, presence and on-chain challenges
/// @notice A challenge is an event addressed to another player: the challenger has opened a peer-to-peer room and
///         names it (5-letter code); the challenged player's client sees the event and can join. Accepting or
///         declining is recorded too, so every duel invitation has a public, timestamped trail.
contract BloodlockLobby {
    mapping(address => string) public names;
    mapping(address => uint64) public lastSeen;

    event Named(address indexed player, string name);
    event Challenged(address indexed from, address indexed to, bytes5 room, bool ranked, bool wager);
    event Answered(address indexed from, address indexed to, bool accepted);

    error BadName();
    error BadTarget();

    /// @notice your fighter name (1..16 bytes), shown on the leaderboard and in challenges
    function setName(string calldata name) external {
        uint256 n = bytes(name).length;
        if (n == 0 || n > 16) revert BadName();
        names[msg.sender] = name;
        lastSeen[msg.sender] = uint64(block.timestamp);
        emit Named(msg.sender, name);
    }

    /// @notice "I'm in the menus": lets others see who is around to fight
    function ping() external {
        lastSeen[msg.sender] = uint64(block.timestamp);
    }

    /// @notice challenge `to` to a duel in room `room` (Practice or Ranked, with or without a sealed wager)
    function challenge(address to, bytes5 room, bool ranked, bool wager) external {
        if (to == msg.sender || to == address(0)) revert BadTarget();
        lastSeen[msg.sender] = uint64(block.timestamp);
        emit Challenged(msg.sender, to, room, ranked, wager);
    }

    /// @notice answer a challenge from `from`
    function answer(address from, bool accepted) external {
        lastSeen[msg.sender] = uint64(block.timestamp);
        emit Answered(from, msg.sender, accepted);
    }

    /// @notice names and last-seen times for a list of players (one call for the whole leaderboard)
    function profiles(address[] calldata who) external view returns (string[] memory n, uint64[] memory seen) {
        n = new string[](who.length);
        seen = new uint64[](who.length);
        for (uint256 i = 0; i < who.length; i++) {
            n[i] = names[who[i]];
            seen[i] = lastSeen[who[i]];
        }
    }
}
