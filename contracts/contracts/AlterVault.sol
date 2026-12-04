// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title AlterVault (stub)
/// @notice Holds the owner's funds and lets the agent trade on SaucerSwap only
///         inside the limits of the owner's Charter. No logic yet: the intended
///         interface is listed below as comments and is not final.
contract AlterVault {
    // ---- Intended state ----
    // address public owner;            // sets the charter, deposits, withdraws
    // address public agent;            // the only account allowed to call swap
    // address public router;           // SaucerSwap router (testnet)
    // bytes32 public charterHash;      // hash of the charter the limits came from
    // uint256 public maxTradeTinybar;  // per-trade cap
    // uint256 public dailyCapTinybar;  // rolling daily cap
    // uint16  public maxSlippageBps;
    // mapping(address => bool) public allowedToken;
    // mapping(address => bool) public bannedToken;
    // bool public paused;

    // ---- Intended events ----
    // event CharterUpdated(bytes32 indexed charterHash, uint256 version);
    // event Swapped(bytes32 indexed intentId, address tokenIn, address tokenOut, uint256 amountIn, uint256 amountOut);
    // event Paused(bool paused);

    // ---- Intended functions (owner) ----
    // constructor(address owner_, address agent_, address router_);
    // function setCharter(
    //     bytes32 charterHash_,
    //     address[] calldata allowed,
    //     address[] calldata banned,
    //     uint256 maxTradeTinybar_,
    //     uint256 dailyCapTinybar_,
    //     uint16 maxSlippageBps_
    // ) external;                                           // onlyOwner
    // function setAgent(address agent_) external;           // onlyOwner
    // function associateToken(address token) external;      // onlyOwner; HTS association (HIP-206)
    // function deposit() external payable;                  // onlyOwner
    // function withdraw(address token, uint256 amount) external; // onlyOwner; address(0) = HBAR
    // function setPaused(bool paused_) external;            // onlyOwner; kill switch

    // ---- Intended functions (agent) ----
    // function swap(
    //     bytes32 intentId,
    //     address tokenIn,
    //     address tokenOut,
    //     uint256 amountIn,
    //     uint256 amountOutMin,
    //     uint256 deadline
    // ) external returns (uint256 amountOut);               // onlyAgent; reverts if any charter check fails

    // ---- Intended views ----
    // function spentToday() external view returns (uint256);
    // function remainingToday() external view returns (uint256);
}
