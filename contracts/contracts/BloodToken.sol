// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";

/// @title cBLOOD: BLOODLOCK's confidential game currency (ERC-7984)
/// @notice Every balance and every transfer amount is an encrypted euint64. Only the holder can decrypt their own
///         balance (the ERC-7984 ACL); the chain, the opponent and the operator see ciphertext handles.
///         Players earn it on the Ranked ladder (with an encrypted random loot bonus) and win it in sealed Versus
///         wagers, both through BloodlockVault, the only minter.
contract BloodToken is ERC7984, ZamaEthereumConfig {
    /// @notice one-time grant for every new fighter, so a first wager is possible
    uint64 public constant STARTER = 100;

    address public immutable owner;
    mapping(address => bool) public minter;
    mapping(address => bool) public claimed;

    event StarterClaimed(address indexed player);
    event MinterSet(address indexed minter, bool on);

    error NotOwner();
    error NotMinter();
    error AlreadyClaimed();

    constructor() ERC7984("BLOODLOCK Blood", "cBLOOD", "") {
        owner = msg.sender;
    }

    /// @dev whole units: a game currency, shown as "120 BLOOD"
    function decimals() public pure override returns (uint8) {
        return 0;
    }

    function setMinter(address m, bool on) external {
        if (msg.sender != owner) revert NotOwner();
        minter[m] = on;
        emit MinterSet(m, on);
    }

    /// @notice the starter purse: 100 cBLOOD, once per address
    function claimStarter() external returns (euint64) {
        if (claimed[msg.sender]) revert AlreadyClaimed();
        claimed[msg.sender] = true;
        emit StarterClaimed(msg.sender);
        return _mint(msg.sender, FHE.asEuint64(STARTER));
    }

    /// @notice mint an encrypted amount (BloodlockVault: ladder rewards)
    function mint(address to, euint64 amount) external returns (euint64 minted) {
        if (!minter[msg.sender]) revert NotMinter();
        require(FHE.isAllowed(amount, msg.sender), ERC7984UnauthorizedUseOfEncryptedAmount(amount, msg.sender));
        minted = _mint(to, amount);
        FHE.allowTransient(minted, msg.sender);
    }
}
