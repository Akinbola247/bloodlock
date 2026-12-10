// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, ebool, euint8, euint64, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";

interface IWorldToken {
    function mint(address to, euint64 amount) external returns (euint64);
}

interface IWorldCrews {
    function addPoint(address player) external;
    function credit(address player, euint64 tax) external;
    function bonusFor(address player) external view returns (bool);
}

/// @title every FHE operation of BLOODLOCK: AFTER DARK, as an external library. It runs by DELEGATECALL in
///        BloodlockWorld's own context (its ACL, its randomness, its storage), and keeps BloodlockWorld under the
///        Sepolia contract-size budget (every distinct FHE operation compiles its own call routine).
library WorldRules {
    struct Cache {
        euint8 tier; // 0 common, 1 rare, 2 epic, 3 legendary
        euint64 amount;
        uint32 serial; // respawns so far
    }

    struct Code {
        euint8 a;
        euint8 b;
        euint8 c;
        euint8 d;
    }

    struct Player {
        uint8 keys;
        uint8 fightsToday;
        uint32 day;
        uint64 lastDaily;
        euint8 heat; // last dig: 0 cold, 1 warm, 2 hot, 3 found
        ebool found;
        uint32 foundRound;
        euint8 hits; // last Lock guess: digits in the right place
        ebool cracked;
        uint32 crackedRound;
        bool huntAsked;
        bool lockAsked;
    }

    /// @notice seal every crate of the district (first draw)
    function spawnAll(Cache[6] storage cs) external {
        for (uint256 i = 0; i < 6; i++) _spawn(cs[i]);
    }

    /// @notice (re)seal a crate: tier (2.3 % legendary, 12 % epic, 29 % rare, else common) and its cBLOOD
    function spawn(Cache storage c) external {
        _spawn(c);
    }

    function _spawn(Cache storage c) private {
        euint8 r = FHE.randEuint8();
        euint8 tier = FHE.select(FHE.lt(r, 6), FHE.asEuint8(3), FHE.select(FHE.lt(r, 36), FHE.asEuint8(2), FHE.select(FHE.lt(r, 110), FHE.asEuint8(1), FHE.asEuint8(0))));
        euint64 base = FHE.select(
            FHE.eq(tier, 3),
            FHE.asEuint64(120),
            FHE.select(FHE.eq(tier, 2), FHE.asEuint64(45), FHE.select(FHE.eq(tier, 1), FHE.asEuint64(18), FHE.asEuint64(6)))
        );
        c.tier = tier;
        c.amount = FHE.add(base, FHE.randEuint64(16));
        c.serial++;
        FHE.allowThis(c.tier);
        FHE.allowThis(c.amount);
    }

    /// @notice loot a crate: crew bonus + crew tax, mint to the opener, who alone can decrypt amount and tier
    function open(Cache storage c, address token, address crews, address player) external returns (bytes32 amountH) {
        euint64 amount = c.amount;
        if (crews != address(0)) {
            if (IWorldCrews(crews).bonusFor(player)) amount = FHE.add(amount, FHE.div(amount, 4));
            euint64 tax = FHE.div(amount, 10);
            FHE.allowTransient(tax, crews);
            IWorldCrews(crews).credit(player, tax);
        }
        FHE.allowThis(amount);
        FHE.allow(amount, player);
        FHE.allow(c.tier, player);
        FHE.allowTransient(amount, token);
        IWorldToken(token).mint(player, amount);
        return FHE.toBytes32(amount);
    }

    /// @notice the relic's rarity: kept by the world, readable by its owner
    function grant(euint8 rarity, address to) external {
        FHE.allowThis(rarity);
        FHE.allow(rarity, to);
    }

    /// @notice hot / cold: Manhattan distance between the encrypted dig and the encrypted treasure
    function dig(Player storage p, externalEuint8 ex, externalEuint8 ey, bytes calldata proof, euint8 tx, euint8 ty, uint32 round) external returns (bytes32) {
        euint8 x = FHE.fromExternal(ex, proof);
        euint8 y = FHE.fromExternal(ey, proof);
        euint8 dx = FHE.select(FHE.ge(x, tx), FHE.sub(x, tx), FHE.sub(tx, x));
        euint8 dy = FHE.select(FHE.ge(y, ty), FHE.sub(y, ty), FHE.sub(ty, y));
        euint8 d = FHE.add(dx, dy);
        ebool found = FHE.eq(d, 0);
        euint8 h = FHE.select(found, FHE.asEuint8(3), FHE.select(FHE.le(d, 2), FHE.asEuint8(2), FHE.select(FHE.le(d, 5), FHE.asEuint8(1), FHE.asEuint8(0))));
        p.heat = h;
        p.found = found;
        p.foundRound = round;
        p.huntAsked = false;
        FHE.allowThis(h);
        FHE.allow(h, msg.sender);
        FHE.allowThis(found);
        FHE.allow(found, msg.sender);
        return FHE.toBytes32(h);
    }

    /// @notice digits of the guess in the right place (out-of-range digits simply never match)
    function guess(Player storage p, Code storage k, externalEuint8 a, externalEuint8 b, externalEuint8 c, externalEuint8 d, bytes calldata proof, uint32 round) external returns (bytes32) {
        euint8 hits = FHE.add(
            FHE.add(_hit(FHE.fromExternal(a, proof), k.a), _hit(FHE.fromExternal(b, proof), k.b)),
            FHE.add(_hit(FHE.fromExternal(c, proof), k.c), _hit(FHE.fromExternal(d, proof), k.d))
        );
        ebool cracked = FHE.eq(hits, 4);
        p.hits = hits;
        p.cracked = cracked;
        p.crackedRound = round;
        p.lockAsked = false;
        FHE.allowThis(hits);
        FHE.allow(hits, msg.sender);
        FHE.allowThis(cracked);
        FHE.allow(cracked, msg.sender);
        return FHE.toBytes32(hits);
    }

    function _hit(euint8 g, euint8 k) private returns (euint8) {
        return FHE.select(FHE.eq(g, k), FHE.asEuint8(1), FHE.asEuint8(0));
    }

}
