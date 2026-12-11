import { parseAbi, parseAbiItem, toEventSelector } from "viem";

/** contracts/contracts/AlterVault.sol */
export const walletAbi = parseAbi([
  "constructor(address owner_, address agent_, address router_, address weth_, uint256 perTradeLimit_, uint256 dailyCap_)",
  "function owner() view returns (address)",
  "function agent() view returns (address)",
  "function router() view returns (address)",
  "function weth() view returns (address)",
  "function paused() view returns (bool)",
  "function perTradeLimit() view returns (uint256)",
  "function dailyCap() view returns (uint256)",
  "function allowedToken(address) view returns (bool)",
  "function spentToday() view returns (uint256)",
  "function remainingToday() view returns (uint256)",
  "function deposit() payable",
  "function withdraw(uint256 amount)",
  "function withdrawToken(address token, uint256 amount)",
  "function setAgent(address agent_)",
  "function setPaused(bool paused_)",
  "function setLimits(uint256 perTradeLimit_, uint256 dailyCap_)",
  "function setTokenAllowed(address token, bool allowed)",
  "function swap(address tokenOut, uint256 amountIn, uint256 minAmountOut) returns (uint256)",
  "function ownerSwap(address tokenOut, uint256 amountIn, uint256 minAmountOut) returns (uint256)",
  "function sell(address tokenIn, uint256 amountIn, uint256 minEthOut) returns (uint256)",
  "function ownerSell(address tokenIn, uint256 amountIn, uint256 minEthOut) returns (uint256)",
  "function version() view returns (uint256)",
  "event Swapped(address indexed caller, address indexed tokenOut, uint256 amountIn, uint256 amountOut, bool byOwner)",
  "event Sold(address indexed caller, address indexed tokenIn, uint256 amountIn, uint256 ethOut, bool byOwner)",
  "event TokenAllowedSet(address indexed token, bool allowed)",
  "event AgentChanged(address indexed agent)",
  "error NotOwner()",
  "error NotAgent()",
  "error WalletPaused()",
  "error TokenNotAllowed(address token)",
  "error OverPerTradeLimit(uint256 amountIn, uint256 limit)",
  "error OverDailyCap(uint256 spentToday, uint256 amountIn, uint256 cap)",
  "error ZeroAmount()",
  "error ZeroAddress()",
  "error InsufficientBalance(uint256 wanted, uint256 available)",
  "error TransferFailed()",
  "error InsufficientTokenBalance(address token, uint256 wanted, uint256 available)",
]);

/** The vault events the history and the allowlist are rebuilt from. */
export const swappedEvent = parseAbiItem("event Swapped(address indexed caller, address indexed tokenOut, uint256 amountIn, uint256 amountOut, bool byOwner)");
export const soldEvent = parseAbiItem("event Sold(address indexed caller, address indexed tokenIn, uint256 amountIn, uint256 ethOut, bool byOwner)");
export const tokenAllowedSetEvent = parseAbiItem("event TokenAllowedSet(address indexed token, bool allowed)");

/** Uniswap V2 router, factory and pair: only what Alter reads or calls. */
export const routerAbi = parseAbi([
  "function getAmountsOut(uint256 amountIn, address[] path) view returns (uint256[] amounts)",
  "function factory() view returns (address)",
  "function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[] amounts)",
  "function swapExactTokensForETH(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline) returns (uint256[] amounts)",
  "function addLiquidityETH(address token, uint256 amountTokenDesired, uint256 amountTokenMin, uint256 amountETHMin, address to, uint256 deadline) payable returns (uint256 amountToken, uint256 amountETH, uint256 liquidity)",
]);
export const factoryAbi = parseAbi(["function getPair(address a, address b) view returns (address)"]);
export const pairAbi = parseAbi([
  "function getReserves() view returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast)",
  "function token0() view returns (address)",
]);
/** The pair's Sync(uint112,uint112) event: the reserves after every swap, mint or burn. */
export const syncEvent = parseAbiItem("event Sync(uint112 reserve0, uint112 reserve1)");
export const SYNC_TOPIC = toEventSelector("Sync(uint112,uint112)");

export const erc20Abi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function transfer(address to, uint256 amount) returns (bool)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
  "function name() view returns (string)",
]);
