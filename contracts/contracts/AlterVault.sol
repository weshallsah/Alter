// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// SaucerSwap V1 router (Uniswap V2 style). Only the two calls the wallet makes.
interface ISaucerSwapRouter {
    function swapExactETHForTokens(uint256 amountOutMin, address[] calldata path, address to, uint256 deadline)
        external
        payable
        returns (uint256[] memory amounts);

    function swapExactTokensForETH(
        uint256 amountIn,
        uint256 amountOutMin,
        address[] calldata path,
        address to,
        uint256 deadline
    ) external returns (uint256[] memory amounts);
}

/// Hedera Token Service system contract (HIP-206). Only association is used.
interface IHederaTokenService {
    function associateToken(address account, address token) external returns (int64 responseCode);
}

/// HTS tokens answer the ERC-20 calls at their own address (HIP-218).
interface IERC20Minimal {
    function transfer(address to, uint256 amount) external returns (bool);
    function approve(address spender, uint256 amount) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
}

/// @title AlterVault
/// @notice The owner's vault / smart wallet. It holds HBAR (the base token).
///         The owner has full control. The agent can only buy allowlisted
///         tokens on SaucerSwap with the wallet's HBAR, or sell them back for
///         HBAR, inside a per-trade limit and a daily cap (both in HBAR: what a
///         buy spends, what a sell receives), and only while not paused.
///         Version 2 adds selling; version 1 vaults (no version()) only buy.
/// @dev    All amounts are tinybars (1 HBAR = 1e8), which is what msg.value
///         and address.balance are inside the Hedera EVM.
///         Enforced here: paused, allowlist, per-trade limit, daily cap.
///         NOT enforced here: slippage policy. The caller passes minAmountOut
///         and the router enforces that number; choosing it is agent-side.
contract AlterVault {
    address internal constant HTS = address(0x167);
    int64 internal constant HTS_SUCCESS = 22;
    int64 internal constant HTS_ALREADY_ASSOCIATED = 194;
    uint256 internal constant SWAP_DEADLINE_SECONDS = 300;
    /// 2: can sell. Version 1 vaults have no version() at all.
    uint256 public constant version = 2;

    address public owner;
    address public agent;
    address public immutable router;
    /// WHBAR token address: first element of every swap path.
    address public immutable whbar;

    bool public paused;
    uint256 public perTradeLimit;
    uint256 public dailyCap;
    mapping(address => bool) public allowedToken;

    /// Day number (block.timestamp / 1 days, UTC) that `spentOnDay` belongs to.
    uint256 public spentDay;
    uint256 internal spentOnDay;

    event Deposited(address indexed from, uint256 amount);
    event Withdrawn(address indexed to, uint256 amount);
    event TokenWithdrawn(address indexed token, address indexed to, uint256 amount);
    event AgentChanged(address indexed agent);
    event PausedSet(bool paused);
    event LimitsSet(uint256 perTradeLimit, uint256 dailyCap);
    event TokenAllowedSet(address indexed token, bool allowed);
    event Swapped(
        address indexed caller, address indexed tokenOut, uint256 amountIn, uint256 amountOut, bool byOwner
    );
    /// A token sold for HBAR: `amountIn` in the token's smallest unit, `hbarOut` in tinybars.
    event Sold(address indexed caller, address indexed tokenIn, uint256 amountIn, uint256 hbarOut, bool byOwner);

    error NotOwner();
    error NotAgent();
    error WalletPaused();
    error TokenNotAllowed(address token);
    error OverPerTradeLimit(uint256 amountIn, uint256 limit);
    error OverDailyCap(uint256 spentToday, uint256 amountIn, uint256 cap);
    error ZeroAmount();
    error ZeroAddress();
    error InsufficientBalance(uint256 wanted, uint256 available);
    error AssociationFailed(int64 responseCode);
    error TransferFailed();
    error InsufficientTokenBalance(address token, uint256 wanted, uint256 available);

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(
        address owner_,
        address agent_,
        address router_,
        address whbar_,
        uint256 perTradeLimit_,
        uint256 dailyCap_
    ) {
        if (owner_ == address(0) || router_ == address(0) || whbar_ == address(0)) revert ZeroAddress();
        owner = owner_;
        agent = agent_;
        router = router_;
        whbar = whbar_;
        perTradeLimit = perTradeLimit_;
        dailyCap = dailyCap_;
        emit AgentChanged(agent_);
        emit LimitsSet(perTradeLimit_, dailyCap_);
    }

    // ---- Deposits (anyone can fund the wallet) ----

    /// The router paying out a sale is not a deposit; Sold records it.
    receive() external payable {
        if (msg.sender != router) emit Deposited(msg.sender, msg.value);
    }

    function deposit() external payable {
        emit Deposited(msg.sender, msg.value);
    }

    // ---- Owner: full control ----

    function withdraw(uint256 amount) external onlyOwner {
        if (amount > address(this).balance) revert InsufficientBalance(amount, address(this).balance);
        (bool ok,) = payable(owner).call{value: amount}("");
        if (!ok) revert TransferFailed();
        emit Withdrawn(owner, amount);
    }

    /// The owner's account must already be associated with `token`.
    function withdrawToken(address token, uint256 amount) external onlyOwner {
        if (!IERC20Minimal(token).transfer(owner, amount)) revert TransferFailed();
        emit TokenWithdrawn(token, owner, amount);
    }

    /// address(0) removes the agent.
    function setAgent(address agent_) external onlyOwner {
        agent = agent_;
        emit AgentChanged(agent_);
    }

    function setPaused(bool paused_) external onlyOwner {
        paused = paused_;
        emit PausedSet(paused_);
    }

    function setLimits(uint256 perTradeLimit_, uint256 dailyCap_) external onlyOwner {
        perTradeLimit = perTradeLimit_;
        dailyCap = dailyCap_;
        emit LimitsSet(perTradeLimit_, dailyCap_);
    }

    /// Allowing a token also associates the wallet with it on HTS, because a
    /// Hedera contract cannot receive a token it is not associated with.
    function setTokenAllowed(address token, bool allowed) external onlyOwner {
        if (token == address(0)) revert ZeroAddress();
        if (allowed) _associate(token);
        allowedToken[token] = allowed;
        emit TokenAllowedSet(token, allowed);
    }

    /// For approved above-limit trades. The allowlist still applies; the
    /// per-trade limit, the daily cap and the pause do not bind the owner.
    function ownerSwap(address tokenOut, uint256 amountIn, uint256 minAmountOut)
        external
        onlyOwner
        returns (uint256 amountOut)
    {
        if (!allowedToken[tokenOut]) revert TokenNotAllowed(tokenOut);
        amountOut = _swap(tokenOut, amountIn, minAmountOut);
        emit Swapped(msg.sender, tokenOut, amountIn, amountOut, true);
    }

    /// Sell side of ownerSwap: the allowlist applies, the limits and the pause do not.
    function ownerSell(address tokenIn, uint256 amountIn, uint256 minHbarOut)
        external
        onlyOwner
        returns (uint256 hbarOut)
    {
        if (!allowedToken[tokenIn]) revert TokenNotAllowed(tokenIn);
        hbarOut = _sell(tokenIn, amountIn, minHbarOut);
        emit Sold(msg.sender, tokenIn, amountIn, hbarOut, true);
    }

    // ---- Agent: two typed actions, every limit checked on real parameters ----

    function swap(address tokenOut, uint256 amountIn, uint256 minAmountOut) external returns (uint256 amountOut) {
        if (msg.sender != agent) revert NotAgent();
        if (paused) revert WalletPaused();
        if (!allowedToken[tokenOut]) revert TokenNotAllowed(tokenOut);
        if (amountIn > perTradeLimit) revert OverPerTradeLimit(amountIn, perTradeLimit);
        uint256 spent = spentToday();
        if (spent + amountIn > dailyCap) revert OverDailyCap(spent, amountIn, dailyCap);

        spentDay = block.timestamp / 1 days;
        spentOnDay = spent + amountIn;

        amountOut = _swap(tokenOut, amountIn, minAmountOut);
        emit Swapped(msg.sender, tokenOut, amountIn, amountOut, false);
    }

    /// Sell `amountIn` of an allowlisted token for HBAR. The HBAR received is
    /// measured, then held to the per-trade limit and the daily cap like a
    /// buy's spend; over either, the whole sale reverts.
    function sell(address tokenIn, uint256 amountIn, uint256 minHbarOut) external returns (uint256 hbarOut) {
        if (msg.sender != agent) revert NotAgent();
        if (paused) revert WalletPaused();
        if (!allowedToken[tokenIn]) revert TokenNotAllowed(tokenIn);

        hbarOut = _sell(tokenIn, amountIn, minHbarOut);

        if (hbarOut > perTradeLimit) revert OverPerTradeLimit(hbarOut, perTradeLimit);
        uint256 spent = spentToday();
        if (spent + hbarOut > dailyCap) revert OverDailyCap(spent, hbarOut, dailyCap);
        spentDay = block.timestamp / 1 days;
        spentOnDay = spent + hbarOut;
        emit Sold(msg.sender, tokenIn, amountIn, hbarOut, false);
    }

    // ---- Views ----

    /// HBAR the agent has spent in the current UTC day.
    function spentToday() public view returns (uint256) {
        return block.timestamp / 1 days == spentDay ? spentOnDay : 0;
    }

    function remainingToday() external view returns (uint256) {
        uint256 spent = spentToday();
        return spent >= dailyCap ? 0 : dailyCap - spent;
    }

    // ---- Internals ----

    function _swap(address tokenOut, uint256 amountIn, uint256 minAmountOut) internal returns (uint256) {
        if (amountIn == 0) revert ZeroAmount();
        if (amountIn > address(this).balance) revert InsufficientBalance(amountIn, address(this).balance);
        address[] memory path = new address[](2);
        path[0] = whbar;
        path[1] = tokenOut;
        uint256[] memory amounts = ISaucerSwapRouter(router).swapExactETHForTokens{value: amountIn}(
            minAmountOut, path, address(this), block.timestamp + SWAP_DEADLINE_SECONDS
        );
        return amounts[amounts.length - 1];
    }

    /// HBAR received, measured on the wallet's own balance rather than taken from the router's word.
    function _sell(address tokenIn, uint256 amountIn, uint256 minHbarOut) internal returns (uint256) {
        if (amountIn == 0) revert ZeroAmount();
        uint256 held = IERC20Minimal(tokenIn).balanceOf(address(this));
        if (amountIn > held) revert InsufficientTokenBalance(tokenIn, amountIn, held);
        if (!IERC20Minimal(tokenIn).approve(router, amountIn)) revert TransferFailed();
        address[] memory path = new address[](2);
        path[0] = tokenIn;
        path[1] = whbar;
        uint256 before = address(this).balance;
        ISaucerSwapRouter(router).swapExactTokensForETH(
            amountIn, minHbarOut, path, address(this), block.timestamp + SWAP_DEADLINE_SECONDS
        );
        return address(this).balance - before;
    }

    function _associate(address token) internal {
        (bool ok, bytes memory result) =
            HTS.call(abi.encodeWithSelector(IHederaTokenService.associateToken.selector, address(this), token));
        int64 code = ok && result.length >= 32 ? int64(abi.decode(result, (int32))) : int64(-1);
        if (code != HTS_SUCCESS && code != HTS_ALREADY_ASSOCIATED) revert AssociationFailed(code);
    }
}
