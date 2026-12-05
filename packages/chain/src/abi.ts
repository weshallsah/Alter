import { parseAbi } from "viem";

/** contracts/contracts/AlterVault.sol */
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
  "function sell(address tokenIn, uint256 amountIn, uint256 minHbarOut) returns (uint256)",
  "function ownerSell(address tokenIn, uint256 amountIn, uint256 minHbarOut) returns (uint256)",
  /** 2 on vaults that can sell; version 1 vaults revert (no such function). */
  "function version() view returns (uint256)",
  "event Swapped(address indexed caller, address indexed tokenOut, uint256 amountIn, uint256 amountOut, bool byOwner)",
  "event Sold(address indexed caller, address indexed tokenIn, uint256 amountIn, uint256 hbarOut, bool byOwner)",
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
  "error AssociationFailed(int64 responseCode)",
  "error TransferFailed()",
  "error InsufficientTokenBalance(address token, uint256 wanted, uint256 available)",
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

/** Every swap function of the V1 router, for decoding an account's past calls (the path names the tokens). */
export const routerSwapAbi = parseAbi([
  "function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable",
  "function swapETHForExactTokens(uint256 amountOut, address[] path, address to, uint256 deadline) payable",
  "function swapExactTokensForETH(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)",
  "function swapTokensForExactETH(uint256 amountOut, uint256 amountInMax, address[] path, address to, uint256 deadline)",
  "function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)",
  "function swapTokensForExactTokens(uint256 amountOut, uint256 amountInMax, address[] path, address to, uint256 deadline)",
  "function swapExactETHForTokensSupportingFeeOnTransferTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable",
  "function swapExactTokensForETHSupportingFeeOnTransferTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)",
  "function swapExactTokensForTokensSupportingFeeOnTransferTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)",
]);

/** topic0 of the pair's Swap(address,uint256,uint256,uint256,uint256,address) event. */
export const SWAP_TOPIC = "0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822";
/** topic0 of the pair's Sync(uint112,uint112) event: the reserves after every swap, mint or burn. */
export const SYNC_TOPIC = "0x1c411e9a96e071241c2f21f7726b17ae89e3cab4c78be50e062b03a9fffbbad1";
