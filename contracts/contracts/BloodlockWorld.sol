// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, ebool, euint8, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {WorldRules, IWorldCrews} from "./WorldRules.sol";
import {WorldSeal} from "./WorldSeal.sol";

interface IWorldLadder {
    function matches(uint256 id)
        external
        view
        returns (uint8 status, uint8 floor, uint8 round, uint8 attacker, uint16 clashIndex, uint64 deadline, bool ranked, address winner, bytes32 po, bytes32 pd);
}

/// @title BLOODLOCK: AFTER DARK, the story district (Rust Market)
/// @notice Everything worth hiding in the street is encrypted (the FHE work itself is in WorldRules):
///  - SEALED CACHES: each crate's loot (cBLOOD + a relic's rarity) is rolled with FHE randomness when it spawns and
///    stays a ciphertext until a player opens it. Nobody, bots reading the chain included, can tell the legendary
///    crate from the common one, so there is nothing to snipe.
///  - THE HUNT: a treasure sits at an encrypted spot on the street grid. A dig sends your position encrypted too; the
///    contract answers hot / warm / cold to you alone. Neither the spot nor anyone's search pattern ever leaks.
///  - CRACK THE LOCK: a 4-digit code drawn with FHE randomness. Guesses are encrypted (nobody can copy yours from the
///    mempool) and the contract tells only you how many digits sit in the right place. The winner proves the crack
///    with a KMS decryption proof, then the old code is opened to everyone.
///  - RELICS: every cache drops a relic whose rarity is encrypted. The owner can decrypt it, reveal it to the world,
///    or let one buyer inspect it privately before a trade (BloodlockAuction sells them by sealed bid).
contract BloodlockWorld is ZamaEthereumConfig {
    using WorldRules for WorldRules.Cache;

    uint8 public constant CACHES = 6;
    uint8 public constant GRID_W = 16;
    uint8 public constant GRID_H = 8;
    uint8 public constant DAILY_KEYS = 5;
    uint8 public constant FIGHT_KEYS = 2;
    uint8 public constant MAX_KEYS = 15;
    uint8 public constant FIGHTS_PER_DAY = 6;
    uint64 public constant LOCK_BASE = 300;
    uint64 public constant LOCK_STEP = 10;

    address public immutable token;
    IWorldLadder public immutable ladder;
    address public immutable owner;
    address public crews;
    address public auction;

    struct Relic {
        address owner;
        uint8 kind; // cosmetic, public
        bool revealed;
        euint8 rarity; // encrypted until its owner reveals it
    }

    WorldRules.Cache[CACHES] internal caches;
    Relic[] public relics;
    mapping(address => WorldRules.Player) internal players;
    mapping(uint256 matchId => bool) public fightClaimed;

    euint8 internal huntX;
    euint8 internal huntY;
    uint32 public huntRound;

    WorldRules.Code internal code;
    uint32 public lockRound;
    uint64 public lockPot;
    uint32 public lockGuesses;

    event Keys(address indexed player, uint8 keys, uint8 reason); // 0 daily, 1 fight
    event CacheOpened(address indexed player, uint8 slot, uint32 serial, uint256 relic, bytes32 amount);
    event Dug(address indexed player, uint32 round, bytes32 heat);
    /// @notice a claim flag opened to the KMS: fetch its decryption proof for `handle`, then claimHunt / claimLock
    event Asked(address indexed player, bool lock, bytes32 handle);
    event TreasureFound(address indexed player, uint32 round, bytes32 prize);
    event Guessed(address indexed player, uint32 round, bytes32 hits, uint64 pot);
    event LockCracked(address indexed player, uint32 round, uint64 pot, bytes32[4] code);
    event RelicRevealed(uint256 indexed relic, bytes32 rarity);
    event RelicShown(uint256 indexed relic, address indexed to);
    event RelicMoved(uint256 indexed relic, address indexed from, address indexed to);

    error NotOwner();
    error NoKeys();
    error BadArg();
    error TooSoon();
    error NotYours();
    error NotWinner();
    error Claimed();
    error Stale();

    constructor(address token_, address ladder_) {
        token = token_;
        ladder = IWorldLadder(ladder_);
        owner = msg.sender;
        lockPot = LOCK_BASE;
        relics.push(); // id 0 = none
    }

    /// @notice one-time wiring (crews and the auction house are deployed after the world) and the first FHE draws:
    ///         the sealed caches, the treasure spot and the Lock code. Kept out of the constructor so the deploy
    ///         stays under Sepolia's per-transaction gas cap.
    function wire(address crews_, address auction_) external {
        if (msg.sender != owner || crews != address(0)) revert NotOwner();
        crews = crews_;
        auction = auction_;
        WorldRules.spawnAll(caches);
        (huntX, huntY) = WorldSeal.hide(GRID_W, GRID_H);
        WorldSeal.reset(code, false);
    }

    // ------------------------------------------------------------------ keys

    /// @notice the daily key grant (every 20 hours)
    function claimDaily() external {
        WorldRules.Player storage p = players[msg.sender];
        if (p.lastDaily != 0 && block.timestamp < p.lastDaily + 20 hours) revert TooSoon();
        p.lastDaily = uint64(block.timestamp);
        _addKeys(p, DAILY_KEYS);
        emit Keys(msg.sender, p.keys, 0);
    }

    /// @notice a street fight is a Practice ladder match: win it, then claim its keys (once per match, a few a day)
    function claimFight(uint256 matchId) external {
        (uint8 status, , , , , , , address winner, , ) = ladder.matches(matchId);
        if (status != 4 || winner != msg.sender) revert NotWinner();
        if (fightClaimed[matchId]) revert Claimed();
        fightClaimed[matchId] = true;
        WorldRules.Player storage p = players[msg.sender];
        uint32 today = uint32(block.timestamp / 1 days);
        if (p.day != today) {
            p.day = today;
            p.fightsToday = 0;
        }
        if (p.fightsToday >= FIGHTS_PER_DAY) revert TooSoon();
        p.fightsToday++;
        _addKeys(p, FIGHT_KEYS);
        if (crews != address(0)) IWorldCrews(crews).addPoint(msg.sender);
        emit Keys(msg.sender, p.keys, 1);
    }

    // ------------------------------------------------------------------ sealed caches

    /// @notice open a crate: its sealed loot is minted to you (cBLOOD) and its relic is yours; the crate respawns sealed
    function openCache(uint8 slot) external returns (uint256 id) {
        if (slot >= CACHES) revert BadArg();
        _spend(players[msg.sender]);
        WorldRules.Cache storage c = caches[slot];
        bytes32 amount = c.open(token, crews, msg.sender);
        id = relics.length;
        relics.push(Relic({owner: msg.sender, kind: uint8(uint256(keccak256(abi.encode(block.prevrandao, id, msg.sender))) % 8), revealed: false, rarity: c.tier}));
        WorldRules.grant(c.tier, msg.sender);
        emit CacheOpened(msg.sender, slot, c.serial, id, amount);
        c.spawn();
    }

    // ------------------------------------------------------------------ the hunt

    /// @notice dig at your (encrypted) spot on the 16 x 8 street grid; the answer is decryptable by you only
    function dig(externalEuint8 x, externalEuint8 y, bytes calldata proof) external {
        WorldRules.Player storage p = players[msg.sender];
        _spend(p);
        emit Dug(msg.sender, huntRound, WorldRules.dig(p, x, y, proof, huntX, huntY, huntRound));
    }

    /// @notice your last dig said FOUND (lock = false) or your last guess cracked the code (lock = true): open that
    ///         one flag to the KMS so the claim can be proven
    function askClaim(bool lock) external {
        WorldRules.Player storage p = players[msg.sender];
        ebool flag = lock ? p.cracked : p.found;
        if ((lock ? p.crackedRound != lockRound : p.foundRound != huntRound) || !FHE.isInitialized(flag)) revert Stale();
        if (lock) p.lockAsked = true;
        else p.huntAsked = true;
        WorldSeal.ask(flag);
        emit Asked(msg.sender, lock, FHE.toBytes32(flag));
    }

    /// @notice claim the treasure with the KMS-signed decryption of your FOUND flag
    function claimHunt(bool found, bytes calldata proof) external {
        WorldRules.Player storage p = players[msg.sender];
        if (!p.huntAsked || p.foundRound != huntRound) revert Stale();
        if (!WorldSeal.proven(p.found, found, proof)) revert NotWinner();
        p.huntAsked = false;
        emit TreasureFound(msg.sender, huntRound, WorldSeal.prize(token, msg.sender, 60, 64));
        huntRound++;
        (huntX, huntY) = WorldSeal.hide(GRID_W, GRID_H);
    }

    // ------------------------------------------------------------------ crack the lock

    /// @notice guess the 4-digit code (digits 0-7, encrypted); you alone learn how many are in the right place
    function guess(externalEuint8 a, externalEuint8 b, externalEuint8 c, externalEuint8 d, bytes calldata proof) external {
        WorldRules.Player storage p = players[msg.sender];
        _spend(p);
        bytes32 hits = WorldRules.guess(p, code, a, b, c, d, proof, lockRound);
        lockGuesses++;
        lockPot += LOCK_STEP; // every try grows the pot
        emit Guessed(msg.sender, lockRound, hits, lockPot);
    }

    /// @notice the crack, proven: take the pot; the old code opens to everyone and a new one is drawn
    function claimLock(bool cracked, bytes calldata proof) external {
        WorldRules.Player storage p = players[msg.sender];
        if (!p.lockAsked || p.crackedRound != lockRound) revert Stale();
        if (!WorldSeal.proven(p.cracked, cracked, proof)) revert NotWinner();
        p.lockAsked = false;
        uint64 pot = lockPot;
        WorldSeal.prize(token, msg.sender, pot, 0);
        emit LockCracked(msg.sender, lockRound, pot, WorldSeal.reset(code, true));
        lockRound++;
        lockPot = LOCK_BASE;
        lockGuesses = 0;
    }

    // ------------------------------------------------------------------ relics

    /// @notice show your relic's rarity to the whole world (publicly decryptable)
    function revealRelic(uint256 id) external {
        Relic storage r = relics[id];
        if (r.owner != msg.sender) revert NotYours();
        r.revealed = true;
        emit RelicRevealed(id, WorldSeal.publish(r.rarity));
    }

    /// @notice let one person decrypt your relic's rarity (a buyer inspecting before a trade)
    function showRelic(uint256 id, address to) external {
        Relic storage r = relics[id];
        if (r.owner != msg.sender) revert NotYours();
        WorldRules.grant(r.rarity, to);
        emit RelicShown(id, to);
    }

    /// @notice give a relic away (the auction house uses this to hand a sold relic to its winner)
    function moveRelic(uint256 id, address to) external {
        if (id == 0 || to == address(0)) revert BadArg();
        if (relics[id].owner != msg.sender) revert NotYours();
        _move(id, to);
    }

    /// @notice the auction house takes a listed relic into escrow (the seller signed the listing)
    function escrow(uint256 id, address seller) external {
        if (msg.sender != auction || id == 0 || relics[id].owner != seller) revert NotYours();
        _move(id, msg.sender);
    }

    /// @notice everything the street HUD needs about one player (the handles decrypt for that player only)
    function playerOf(address who)
        external
        view
        returns (uint8 keys, uint8 fightsToday, uint64 lastDaily, euint8 heat, uint32 digRound, euint8 hits, uint32 guessRound, uint256 relicCount)
    {
        WorldRules.Player storage p = players[who];
        uint8 f = p.day == uint32(block.timestamp / 1 days) ? p.fightsToday : 0;
        return (p.keys, f, p.lastDaily, p.heat, p.foundRound, p.hits, p.crackedRound, relics.length);
    }

    // ------------------------------------------------------------------ internals

    function _move(uint256 id, address to) private {
        Relic storage r = relics[id];
        emit RelicMoved(id, r.owner, to);
        r.owner = to;
        WorldRules.grant(r.rarity, to);
    }

    function _spend(WorldRules.Player storage p) private {
        if (crews == address(0)) revert Stale(); // not wired yet: nothing is sealed
        if (p.keys == 0) revert NoKeys();
        p.keys--;
    }

    function _addKeys(WorldRules.Player storage p, uint8 n) private {
        uint8 k = p.keys + n;
        p.keys = k > MAX_KEYS ? MAX_KEYS : k;
    }
}
