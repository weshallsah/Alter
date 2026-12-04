import { parseAbi } from "viem";

/** contracts/contracts/AlterWallet.sol */
export const walletAbi = parseAbi([
  "constructor(address owner_, address agent_, address router_, address whbar_, uint256 perTradeLimit_, uint256 dailyCap_)",
  "function owner() view returns (address)",
  "function agent() view returns (address)",
  "function router() view returns (address)",
  "function whbar() view returns (address)",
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
  "event Swapped(address indexed caller, address indexed tokenOut, uint256 amountIn, uint256 amountOut, bool byOwner)",
  "error NotOwner()",
  "error NotAgent()",
  "error WalletPaused()",
  "error TokenNotAllowed(address token)",
  "error OverPerTradeLimit(uint256 amountIn, uint256 limit)",
  "error OverDailyCap(uint256 spentToday, uint256 amountIn, uint256 cap)",
  "error ZeroAmount()",
  "error ZeroAddress()",
  "error InsufficientBalance(uint256 wanted, uint256 available)",
  "error AssociationFailed(int64 responseCode)",
  "error TransferFailed()",
]);

/** SaucerSwap V1 (Uniswap V2 style) router, factory and pair: only what Alter reads or calls. */
export const routerAbi = parseAbi([
  "function getAmountsOut(uint256 amountIn, address[] path) view returns (uint256[] amounts)",
  "function factory() view returns (address)",
  "function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[] amounts)",
  "function swapExactTokensForETH(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline) returns (uint256[] amounts)",
]);
export const factoryAbi = parseAbi(["function getPair(address a, address b) view returns (address)"]);
export const pairAbi = parseAbi([
  "function getReserves() view returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast)",
  "function token0() view returns (address)",
]);
export const erc20Abi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
]);
