// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title AlterWallet (stub)
/// @notice The owner's smart wallet. It holds the funds. The owner has full
///         control; the agent is a session key that can only swap on SaucerSwap
///         inside the limits of the owner's Charter, and can be revoked at any
///         time. No logic yet: the intended interface is listed below as
///         comments and is not final.
/// @dev    Plain contract wallet, called directly by the owner's and the agent's
///         own accounts. No ERC-4337 (EntryPoint, bundler, paymaster).
contract AlterWallet {
    // ---- Intended state ----
    // address public owner;             // full control of the wallet
    // address public router;            // SaucerSwap router (testnet), the only contract the agent can reach
    //
    // Session key (the agent)
    // address public agent;             // the agent's own account; address(0) = no session
    // uint64  public sessionExpiry;     // unix seconds; the session is dead after this
    //
    // Charter limits applied to the session key
    // bytes32 public charterHash;       // hash of the charter the limits came from
    // uint256 public maxTradeTinybar;   // per-trade cap
    // uint256 public dailyCapTinybar;   // rolling daily cap
    // uint16  public maxSlippageBps;
    // mapping(address => bool) public allowedToken;
    // mapping(address => bool) public bannedToken;

    // ---- Intended events ----
    // event SessionGranted(address indexed agent, uint64 expiry);
    // event SessionRevoked(address indexed agent);
    // event CharterUpdated(bytes32 indexed charterHash, uint256 version);
    // event Swapped(bytes32 indexed intentId, address tokenIn, address tokenOut, uint256 amountIn, uint256 amountOut);
    // event Executed(address indexed target, uint256 value, bytes data);

    // ---- Intended functions (owner: full control) ----
    // constructor(address owner_, address router_);
    // receive() external payable;                            // accept HBAR
    // function execute(address target, uint256 value, bytes calldata data)
    //     external returns (bytes memory);                   // onlyOwner; any call, including withdrawals
    // function associateToken(address token) external;       // onlyOwner; HTS association (HIP-206)
    // function setCharter(
    //     bytes32 charterHash_,
    //     address[] calldata allowed,
    //     address[] calldata banned,
    //     uint256 maxTradeTinybar_,
    //     uint256 dailyCapTinybar_,
    //     uint16 maxSlippageBps_
    // ) external;                                            // onlyOwner
    // function grantSession(address agent_, uint64 expiry) external; // onlyOwner
    // function revokeSession() external;                     // onlyOwner; kill switch

    // ---- Intended functions (agent: session key) ----
    // The agent gets a typed swap, not a generic execute, so every limit can be
    // checked on real parameters instead of on decoded calldata.
    // function swap(
    //     bytes32 intentId,
    //     address tokenIn,
    //     address tokenOut,
    //     uint256 amountIn,
    //     uint256 amountOutMin,
    //     uint256 deadline
    // ) external returns (uint256 amountOut);                // onlySession; reverts if any charter check fails

    // ---- Intended views ----
    // function sessionActive() external view returns (bool);
    // function spentToday() external view returns (uint256);
    // function remainingToday() external view returns (uint256);
}
