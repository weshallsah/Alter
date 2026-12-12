// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// Uniswap V2 style router (Router02). Only the two calls the wallet makes.
interface IV2Router {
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

/// The ERC-20 calls the wallet makes.
interface IERC20Minimal {
    function transfer(address to, uint256 amount) external returns (bool);
    function approve(address spender, uint256 amount) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
}

/// @title AlterVault
/// @notice The owner's vault / smart wallet. It holds ETH (the base token).
///         The owner has full control. The agent can only buy allowlisted
///         tokens on a Uniswap V2 router with the wallet's ETH, or sell them
///         back for ETH, inside a per-trade limit and a daily cap (both in ETH:
///         what a buy spends, what a sell receives), and only while not paused.
/// @dev    All amounts are wei (1 ETH = 1e18), which is what msg.value
///         and address.balance are.
///         Enforced here: paused, allowlist, per-trade limit, daily cap.
///         NOT enforced here: slippage policy. The caller passes minAmountOut
///         and the router enforces that number; choosing it is agent-side.
contract AlterVault {
    uint256 internal constant SWAP_DEADLINE_SECONDS = 300;
    /// 2: can sell.
    uint256 public constant version = 2;

    address public owner;
    address public agent;
    address public immutable router;
    /// WETH token address: first element of every swap path.
    address public immutable weth;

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
    /// A token sold for ETH: `amountIn` in the token's smallest unit, `ethOut` in wei.
    event Sold(address indexed caller, address indexed tokenIn, uint256 amountIn, uint256 ethOut, bool byOwner);

    error NotOwner();
    error NotAgent();
    error WalletPaused();
    error TokenNotAllowed(address token);
    error OverPerTradeLimit(uint256 amountIn, uint256 limit);
    error OverDailyCap(uint256 spentToday, uint256 amountIn, uint256 cap);
    error ZeroAmount();
    error ZeroAddress();
    error InsufficientBalance(uint256 wanted, uint256 available);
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
        address weth_,
        uint256 perTradeLimit_,
        uint256 dailyCap_
    ) {
        if (owner_ == address(0) || router_ == address(0) || weth_ == address(0)) revert ZeroAddress();
        owner = owner_;
        agent = agent_;
        router = router_;
        weth = weth_;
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

    function setTokenAllowed(address token, bool allowed) external onlyOwner {
        if (token == address(0)) revert ZeroAddress();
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
    function ownerSell(address tokenIn, uint256 amountIn, uint256 minEthOut)
        external
        onlyOwner
        returns (uint256 ethOut)
    {
        if (!allowedToken[tokenIn]) revert TokenNotAllowed(tokenIn);
        ethOut = _sell(tokenIn, amountIn, minEthOut);
        emit Sold(msg.sender, tokenIn, amountIn, ethOut, true);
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

    /// Sell `amountIn` of an allowlisted token for ETH. The ETH received is
    /// measured, then held to the per-trade limit and the daily cap like a
    /// buy's spend; over either, the whole sale reverts.
    function sell(address tokenIn, uint256 amountIn, uint256 minEthOut) external returns (uint256 ethOut) {
        if (msg.sender != agent) revert NotAgent();
        if (paused) revert WalletPaused();
        if (!allowedToken[tokenIn]) revert TokenNotAllowed(tokenIn);

        ethOut = _sell(tokenIn, amountIn, minEthOut);

        if (ethOut > perTradeLimit) revert OverPerTradeLimit(ethOut, perTradeLimit);
        uint256 spent = spentToday();
        if (spent + ethOut > dailyCap) revert OverDailyCap(spent, ethOut, dailyCap);
        spentDay = block.timestamp / 1 days;
        spentOnDay = spent + ethOut;
        emit Sold(msg.sender, tokenIn, amountIn, ethOut, false);
    }

    // ---- Views ----

    /// ETH the agent has spent in the current UTC day.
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
        path[0] = weth;
        path[1] = tokenOut;
        uint256[] memory amounts = IV2Router(router).swapExactETHForTokens{value: amountIn}(
            minAmountOut, path, address(this), block.timestamp + SWAP_DEADLINE_SECONDS
        );
        return amounts[amounts.length - 1];
    }

    /// ETH received, measured on the wallet's own balance rather than taken from the router's word.
    function _sell(address tokenIn, uint256 amountIn, uint256 minEthOut) internal returns (uint256) {
        if (amountIn == 0) revert ZeroAmount();
        uint256 held = IERC20Minimal(tokenIn).balanceOf(address(this));
        if (amountIn > held) revert InsufficientTokenBalance(tokenIn, amountIn, held);
        if (!IERC20Minimal(tokenIn).approve(router, amountIn)) revert TransferFailed();
        address[] memory path = new address[](2);
        path[0] = tokenIn;
        path[1] = weth;
        uint256 before = address(this).balance;
        IV2Router(router).swapExactTokensForETH(
            amountIn, minEthOut, path, address(this), block.timestamp + SWAP_DEADLINE_SECONDS
        );
        return address(this).balance - before;
    }
}
