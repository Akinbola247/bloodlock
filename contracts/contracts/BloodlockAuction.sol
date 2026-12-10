// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, ebool, euint8, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

interface IAuctionToken {
    function confidentialTransfer(address to, euint64 amount) external returns (euint64);
    function confidentialTransferFrom(address from, address to, euint64 amount) external returns (euint64);
}

interface IAuctionWorld {
    function escrow(uint256 id, address seller) external;
    function moveRelic(uint256 id, address to) external;
}

/// @title BLOODLOCK: AFTER DARK, the night auction
/// @notice Relics sell by SEALED BID. Bids are encrypted cBLOOD, escrowed here; the running maximum is kept with
///         FHE.gt / FHE.select, so no bid is ever seen, not even by the seller. At the close only the winner's seat is
///         opened (with a KMS proof); the price stays private to the buyer and the seller, and every losing bid goes
///         back untouched. A bid above the bidder's purse silently becomes 0 (ERC-7984): a bluff reveals nothing.
contract BloodlockAuction is ZamaEthereumConfig {
    uint8 public constant MAX_BIDS = 12;

    IAuctionToken public immutable token;
    IAuctionWorld public immutable world;

    struct Auction {
        address seller;
        uint256 relic;
        uint64 endsAt;
        uint8 bids;
        uint8 state; // 1 open, 2 closing (winning seat opened to the KMS), 3 done
        euint64 best;
        euint8 bestSeat;
    }

    Auction[] public auctions; // id 0 = none
    mapping(uint256 auction => address[]) internal bidders;
    mapping(uint256 auction => euint64[]) internal bidOf;
    mapping(uint256 auction => mapping(address => bool)) public hasBid;

    event Listed(uint256 indexed auction, address indexed seller, uint256 relic, uint64 endsAt);
    event Bid(uint256 indexed auction, address indexed bidder, uint8 seat, bytes32 amount);
    event Closing(uint256 indexed auction, bytes32 seat);
    event Sold(uint256 indexed auction, address indexed winner, uint256 relic, bytes32 price);
    event Unsold(uint256 indexed auction);

    error BadArg();
    error WrongState();
    error Full();

    constructor(address token_, address world_) {
        token = IAuctionToken(token_);
        world = IAuctionWorld(world_);
        auctions.push();
    }

    /// @notice put a relic up for a sealed-bid auction (it sits in escrow here until the close)
    function list(uint256 relic, uint64 duration) external returns (uint256 id) {
        if (duration < 2 minutes || duration > 3 days) revert BadArg();
        world.escrow(relic, msg.sender);
        id = auctions.length;
        auctions.push();
        Auction storage a = auctions[id];
        a.seller = msg.sender;
        a.relic = relic;
        a.endsAt = uint64(block.timestamp) + duration;
        a.state = 1;
        a.best = FHE.asEuint64(0);
        a.bestSeat = FHE.asEuint8(0);
        FHE.allowThis(a.best);
        FHE.allowThis(a.bestSeat);
        emit Listed(id, msg.sender, relic, a.endsAt);
    }

    /// @notice a sealed bid in cBLOOD (needs `token.setOperator(auction, until)`); one per bidder
    function bid(uint256 id, externalEuint64 encAmount, bytes calldata proof) external {
        Auction storage a = auctions[id];
        if (a.state != 1 || block.timestamp >= a.endsAt) revert WrongState();
        if (msg.sender == a.seller || hasBid[id][msg.sender]) revert BadArg();
        if (a.bids >= MAX_BIDS) revert Full();
        euint64 asked = FHE.fromExternal(encAmount, proof);
        FHE.allowTransient(asked, address(token));
        euint64 got = token.confidentialTransferFrom(msg.sender, address(this), asked);
        FHE.allowThis(got);
        FHE.allow(got, msg.sender);
        uint8 seat = a.bids++;
        hasBid[id][msg.sender] = true;
        bidders[id].push(msg.sender);
        bidOf[id].push(got);
        ebool higher = FHE.gt(got, a.best);
        a.best = FHE.select(higher, got, a.best);
        a.bestSeat = FHE.select(higher, FHE.asEuint8(seat), a.bestSeat);
        FHE.allowThis(a.best);
        FHE.allowThis(a.bestSeat);
        emit Bid(id, msg.sender, seat, FHE.toBytes32(got));
    }

    /// @notice after the end: open the winning seat (only the seat, never a price) to the KMS. Anyone may call.
    function close(uint256 id) external {
        Auction storage a = auctions[id];
        if (a.state != 1 || block.timestamp < a.endsAt) revert WrongState();
        if (a.bids == 0) {
            a.state = 3;
            world.moveRelic(a.relic, a.seller);
            emit Unsold(id);
            return;
        }
        a.state = 2;
        FHE.makePubliclyDecryptable(a.bestSeat);
        emit Closing(id, FHE.toBytes32(a.bestSeat));
    }

    /// @notice settle with the KMS-signed seat: relic to the winner, the winning bid to the seller, the rest refunded
    function finalize(uint256 id, uint8 seat, bytes calldata proof) external {
        Auction storage a = auctions[id];
        if (a.state != 2) revert WrongState();
        bytes32[] memory h = new bytes32[](1);
        h[0] = FHE.toBytes32(a.bestSeat);
        FHE.checkSignatures(h, abi.encode(seat), proof);
        a.state = 3;
        address winner = bidders[id][seat];
        world.moveRelic(a.relic, winner);
        euint64[] storage bs = bidOf[id];
        for (uint8 i = 0; i < bs.length; i++) {
            FHE.allowTransient(bs[i], address(token));
            token.confidentialTransfer(i == seat ? a.seller : bidders[id][i], bs[i]);
        }
        FHE.allow(bs[seat], a.seller); // the price: the buyer and the seller can read it, nobody else
        emit Sold(id, winner, a.relic, FHE.toBytes32(bs[seat]));
    }

    function auctionCount() external view returns (uint256) {
        return auctions.length;
    }

    function biddersOf(uint256 id) external view returns (address[] memory) {
        return bidders[id];
    }

    function bestSeatOf(uint256 id) external view returns (euint8) {
        return auctions[id].bestSeat;
    }
}
