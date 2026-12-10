// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

interface ICrewToken {
    function mint(address to, euint64 amount) external returns (euint64);
}

/// @title BLOODLOCK: AFTER DARK, crews
/// @notice Crews hold the district: every street fight a member wins scores a point for the week, and the week's
///         leading crew loots a quarter more from every sealed cache. Each crew has an ENCRYPTED TREASURY (10 % on top
///         of its members' cache loot, added as ciphertext by BloodlockWorld): only the captain can read it or pay it
///         out, so rival crews cannot size up a war chest.
contract BloodlockCrews is ZamaEthereumConfig {
    ICrewToken public immutable token;
    address public immutable world;

    struct Crew {
        string name;
        address captain;
        uint16 members;
        euint64 treasury;
    }

    Crew[] public crews; // id 0 = no crew
    mapping(address => uint256) public crewOf;
    mapping(uint256 week => mapping(uint256 crew => uint32)) public points;
    mapping(uint256 week => uint256) public leader;

    event CrewCreated(uint256 indexed crew, address indexed captain, string name);
    event CrewJoined(uint256 indexed crew, address indexed player);
    event CrewLeft(uint256 indexed crew, address indexed player);
    event Point(uint256 indexed crew, uint256 week, uint32 points, uint256 leader);
    event TreasuryPaid(uint256 indexed crew, address indexed member, bytes32 amount);

    error NotWorld();
    error BadArg();
    error InCrew();
    error NotCaptain();

    constructor(address token_, address world_) {
        token = ICrewToken(token_);
        world = world_;
        crews.push();
    }

    function week() public view returns (uint256) {
        return block.timestamp / 1 weeks;
    }

    function createCrew(string calldata name) external returns (uint256 id) {
        if (crewOf[msg.sender] != 0) revert InCrew();
        if (bytes(name).length == 0 || bytes(name).length > 16) revert BadArg();
        id = crews.length;
        crews.push();
        Crew storage c = crews[id];
        c.name = name;
        c.captain = msg.sender;
        c.members = 1;
        c.treasury = FHE.asEuint64(0);
        FHE.allowThis(c.treasury);
        FHE.allow(c.treasury, msg.sender);
        crewOf[msg.sender] = id;
        emit CrewCreated(id, msg.sender, name);
    }

    function joinCrew(uint256 id) external {
        if (crewOf[msg.sender] != 0) revert InCrew();
        if (id == 0 || id >= crews.length) revert BadArg();
        crews[id].members++;
        crewOf[msg.sender] = id;
        emit CrewJoined(id, msg.sender);
    }

    /// @notice leave your crew (a captain who leaves leaves the treasury frozen with the crew)
    function leaveCrew() external {
        uint256 id = crewOf[msg.sender];
        if (id == 0) revert BadArg();
        crews[id].members--;
        crewOf[msg.sender] = 0;
        emit CrewLeft(id, msg.sender);
    }

    function crewCount() external view returns (uint256) {
        return crews.length;
    }

    /// @notice the world: a member won a street fight
    function addPoint(address player) external {
        if (msg.sender != world) revert NotWorld();
        uint256 c = crewOf[player];
        if (c == 0) return;
        uint256 w = week();
        uint32 pts = ++points[w][c];
        if (c != leader[w] && pts > points[w][leader[w]]) leader[w] = c;
        emit Point(c, w, pts, leader[w]);
    }

    /// @notice the world: a member opened a cache; the crew treasury takes the (encrypted) tax
    function credit(address player, euint64 tax) external {
        if (msg.sender != world) revert NotWorld();
        uint256 id = crewOf[player];
        if (id == 0) return;
        Crew storage c = crews[id];
        c.treasury = FHE.add(c.treasury, tax);
        FHE.allowThis(c.treasury);
        FHE.allow(c.treasury, c.captain);
    }

    /// @notice the district bonus: members of this week's leading crew
    function bonusFor(address player) external view returns (bool) {
        uint256 c = crewOf[player];
        return c != 0 && c == leader[week()];
    }

    /// @notice the captain pays a member from the treasury (an encrypted amount, capped at what is there)
    function payout(address member, externalEuint64 encAmount, bytes calldata proof) external {
        uint256 id = crewOf[member];
        Crew storage c = crews[id];
        if (id == 0 || c.captain != msg.sender) revert NotCaptain();
        euint64 amount = FHE.min(FHE.fromExternal(encAmount, proof), c.treasury);
        c.treasury = FHE.sub(c.treasury, amount);
        FHE.allowThis(c.treasury);
        FHE.allow(c.treasury, c.captain);
        FHE.allowThis(amount);
        FHE.allow(amount, member);
        FHE.allow(amount, msg.sender);
        FHE.allowTransient(amount, address(token));
        token.mint(member, amount);
        emit TreasuryPaid(id, member, FHE.toBytes32(amount));
    }

    function treasuryOf(uint256 id) external view returns (euint64) {
        return crews[id].treasury;
    }
}
