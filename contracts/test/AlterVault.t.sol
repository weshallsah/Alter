// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AlterVault} from "../contracts/AlterVault.sol";

/// The cheatcodes these tests use (Foundry-compatible, provided by Hardhat 3).
interface Vm {
    function prank(address sender) external;
    function deal(address who, uint256 newBalance) external;
    function warp(uint256 timestamp) external;
    function etch(address who, bytes calldata code) external;
    function expectRevert(bytes calldata data) external;
    function expectRevert(bytes4 data) external;
}

/// Stands in for the Uniswap V2 router: pays out nothing, reports 50 units of
/// token per wei, and reverts like the real one when the minimum is not met.
contract MockRouter {
    uint256 public lastValue;
    address public lastTokenOut;
    address public lastTo;

    function swapExactETHForTokens(uint256 amountOutMin, address[] calldata path, address to, uint256)
        external
        payable
        returns (uint256[] memory amounts)
    {
        amounts = new uint256[](2);
        amounts[0] = msg.value;
        amounts[1] = msg.value * 50;
        require(amounts[1] >= amountOutMin, "INSUFFICIENT_OUTPUT_AMOUNT");
        lastValue = msg.value;
        lastTokenOut = path[1];
        lastTo = to;
    }

    /// Pulls the tokens like the real router (needs the allowance), pays 1 wei per 50 units.
    function swapExactTokensForETH(uint256 amountIn, uint256 amountOutMin, address[] calldata path, address to, uint256)
        external
        returns (uint256[] memory amounts)
    {
        MockToken(path[0]).transferFrom(msg.sender, address(this), amountIn);
        amounts = new uint256[](2);
        amounts[0] = amountIn;
        amounts[1] = amountIn / 50;
        require(amounts[1] >= amountOutMin, "INSUFFICIENT_OUTPUT_AMOUNT");
        lastTokenOut = path[0];
        lastTo = to;
        (bool ok,) = payable(to).call{value: amounts[1]}("");
        require(ok, "pay out");
    }
}

contract MockToken {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        return true;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        require(allowance[from][msg.sender] >= amount, "allowance");
        allowance[from][msg.sender] -= amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        return true;
    }
}

contract AlterVaultTest {
    Vm internal constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    address internal constant OWNER = address(0x0A11CE);
    address internal constant AGENT = address(0xA6E47);
    address internal constant STRANGER = address(0x5712A);
    address internal constant WETH = address(0x3AD2);
    address internal constant TOKEN = address(0x5A0CE);
    address internal constant OTHER = address(0x07E2);

    uint256 internal constant ETH = 1e18;
    uint256 internal constant PER_TRADE = 2 * ETH;
    uint256 internal constant DAILY = 5 * ETH;

    MockRouter internal router;
    AlterVault internal wallet;

    function setUp() public {
        vm.warp(1_800_000_000);
        router = new MockRouter();
        wallet = new AlterVault(OWNER, AGENT, address(router), WETH, PER_TRADE, DAILY);
        vm.deal(address(wallet), 100 * ETH);
        vm.prank(OWNER);
        wallet.setTokenAllowed(TOKEN, true);
    }

    function check(bool ok, string memory what) internal pure {
        require(ok, what);
    }

    // ---- swap: happy path ----

    function test_AgentSwapWithinLimits() public {
        vm.prank(AGENT);
        uint256 out = wallet.swap(TOKEN, 1 * ETH, 1);
        check(out == 50 * ETH, "amountOut");
        check(router.lastValue() == 1 * ETH, "router value");
        check(router.lastTokenOut() == TOKEN, "path");
        check(router.lastTo() == address(wallet), "recipient is the wallet");
        check(wallet.spentToday() == 1 * ETH, "spentToday");
        check(wallet.remainingToday() == DAILY - 1 * ETH, "remainingToday");
        check(address(wallet).balance == 99 * ETH, "balance");
    }

    function test_SwapAtExactlyThePerTradeLimit() public {
        vm.prank(AGENT);
        wallet.swap(TOKEN, PER_TRADE, 1);
        check(wallet.spentToday() == PER_TRADE, "spentToday");
    }

    // ---- swap: every revert path ----

    function test_RevertWhen_CallerIsNotAgent() public {
        vm.expectRevert(AlterVault.NotAgent.selector);
        vm.prank(STRANGER);
        wallet.swap(TOKEN, 1 * ETH, 1);
    }

    function test_RevertWhen_OwnerCallsAgentSwap() public {
        vm.expectRevert(AlterVault.NotAgent.selector);
        vm.prank(OWNER);
        wallet.swap(TOKEN, 1 * ETH, 1);
    }

    function test_RevertWhen_Paused() public {
        vm.prank(OWNER);
        wallet.setPaused(true);
        vm.expectRevert(AlterVault.WalletPaused.selector);
        vm.prank(AGENT);
        wallet.swap(TOKEN, 1 * ETH, 1);
    }

    function test_UnpauseRestoresTrading() public {
        vm.prank(OWNER);
        wallet.setPaused(true);
        vm.prank(OWNER);
        wallet.setPaused(false);
        vm.prank(AGENT);
        wallet.swap(TOKEN, 1 * ETH, 1);
    }

    function test_RevertWhen_TokenNotAllowlisted() public {
        vm.expectRevert(abi.encodeWithSelector(AlterVault.TokenNotAllowed.selector, OTHER));
        vm.prank(AGENT);
        wallet.swap(OTHER, 1 * ETH, 1);
    }

    function test_RevertWhen_TokenRemovedFromAllowlist() public {
        vm.prank(OWNER);
        wallet.setTokenAllowed(TOKEN, false);
        vm.expectRevert(abi.encodeWithSelector(AlterVault.TokenNotAllowed.selector, TOKEN));
        vm.prank(AGENT);
        wallet.swap(TOKEN, 1 * ETH, 1);
    }

    function test_RevertWhen_OverPerTradeLimit() public {
        vm.expectRevert(abi.encodeWithSelector(AlterVault.OverPerTradeLimit.selector, PER_TRADE + 1, PER_TRADE));
        vm.prank(AGENT);
        wallet.swap(TOKEN, PER_TRADE + 1, 1);
    }

    function test_RevertWhen_OverDailyCap() public {
        vm.prank(AGENT);
        wallet.swap(TOKEN, 2 * ETH, 1);
        vm.prank(AGENT);
        wallet.swap(TOKEN, 2 * ETH, 1);
        // 4 spent, cap 5: 2 more does not fit, 1 more does.
        vm.expectRevert(abi.encodeWithSelector(AlterVault.OverDailyCap.selector, 4 * ETH, 2 * ETH, DAILY));
        vm.prank(AGENT);
        wallet.swap(TOKEN, 2 * ETH, 1);
        vm.prank(AGENT);
        wallet.swap(TOKEN, 1 * ETH, 1);
        check(wallet.remainingToday() == 0, "cap used up");
    }

    function test_DailyCapResetsOnTheNextDay() public {
        vm.prank(AGENT);
        wallet.swap(TOKEN, 2 * ETH, 1);
        vm.prank(AGENT);
        wallet.swap(TOKEN, 2 * ETH, 1);
        vm.warp(1_800_000_000 + 1 days);
        check(wallet.spentToday() == 0, "new day starts at zero");
        vm.prank(AGENT);
        wallet.swap(TOKEN, 2 * ETH, 1);
        check(wallet.spentToday() == 2 * ETH, "spentToday after reset");
    }

    function test_RevertWhen_ZeroAmount() public {
        vm.expectRevert(AlterVault.ZeroAmount.selector);
        vm.prank(AGENT);
        wallet.swap(TOKEN, 0, 1);
    }

    function test_RevertWhen_WalletBalanceTooLow() public {
        vm.deal(address(wallet), ETH / 2);
        vm.expectRevert(abi.encodeWithSelector(AlterVault.InsufficientBalance.selector, 1 * ETH, ETH / 2));
        vm.prank(AGENT);
        wallet.swap(TOKEN, 1 * ETH, 1);
    }

    function test_RevertWhen_RouterRejectsMinAmountOut() public {
        vm.expectRevert(bytes("INSUFFICIENT_OUTPUT_AMOUNT"));
        vm.prank(AGENT);
        wallet.swap(TOKEN, 1 * ETH, 51 * ETH);
    }

    function test_FailedSwapDoesNotCountTowardsTheCap() public {
        vm.prank(AGENT);
        try wallet.swap(TOKEN, 1 * ETH, 51 * ETH) {
            revert("expected a revert");
        } catch {}
        check(wallet.spentToday() == 0, "nothing spent");
    }

    // ---- ownerSwap ----

    function test_OwnerSwapIgnoresPerTradeLimitAndDailyCap() public {
        vm.prank(OWNER);
        uint256 out = wallet.ownerSwap(TOKEN, 20 * ETH, 1);
        check(out == 1000 * ETH, "amountOut");
        check(wallet.spentToday() == 0, "owner swaps do not use the agent's daily cap");
    }

    function test_RevertWhen_OwnerSwapTokenNotAllowlisted() public {
        vm.expectRevert(abi.encodeWithSelector(AlterVault.TokenNotAllowed.selector, OTHER));
        vm.prank(OWNER);
        wallet.ownerSwap(OTHER, 1 * ETH, 1);
    }

    function test_RevertWhen_AgentCallsOwnerSwap() public {
        vm.expectRevert(AlterVault.NotOwner.selector);
        vm.prank(AGENT);
        wallet.ownerSwap(TOKEN, 1 * ETH, 1);
    }

    // ---- owner controls ----

    function test_RevertWhen_NonOwnerUsesOwnerControls() public {
        vm.expectRevert(AlterVault.NotOwner.selector);
        vm.prank(AGENT);
        wallet.setPaused(true);

        vm.expectRevert(AlterVault.NotOwner.selector);
        vm.prank(AGENT);
        wallet.setLimits(1000 * ETH, 1000 * ETH);

        vm.expectRevert(AlterVault.NotOwner.selector);
        vm.prank(AGENT);
        wallet.setTokenAllowed(OTHER, true);

        vm.expectRevert(AlterVault.NotOwner.selector);
        vm.prank(AGENT);
        wallet.setAgent(AGENT);

        vm.expectRevert(AlterVault.NotOwner.selector);
        vm.prank(AGENT);
        wallet.withdraw(1);

        vm.expectRevert(AlterVault.NotOwner.selector);
        vm.prank(AGENT);
        wallet.withdrawToken(TOKEN, 1);
    }

    function test_SetLimitsTakesEffect() public {
        vm.prank(OWNER);
        wallet.setLimits(10 * ETH, 10 * ETH);
        vm.prank(AGENT);
        wallet.swap(TOKEN, 8 * ETH, 1);
    }

    function test_SetAgentReplacesTheAgent() public {
        vm.prank(OWNER);
        wallet.setAgent(STRANGER);
        vm.expectRevert(AlterVault.NotAgent.selector);
        vm.prank(AGENT);
        wallet.swap(TOKEN, 1 * ETH, 1);
        vm.prank(STRANGER);
        wallet.swap(TOKEN, 1 * ETH, 1);
    }

    function test_AllowingATokenJustSetsTheFlag() public {
        vm.prank(OWNER);
        wallet.setTokenAllowed(address(0xA550C), true);
        check(wallet.allowedToken(address(0xA550C)), "allowed");
        vm.prank(OWNER);
        wallet.setTokenAllowed(address(0xA550C), false);
        check(!wallet.allowedToken(address(0xA550C)), "disallowed");
    }

    function test_RevokeAgentStopsTrading() public {
        vm.prank(OWNER);
        wallet.setAgent(address(0));
        check(wallet.agent() == address(0), "agent removed");
        vm.expectRevert(AlterVault.NotAgent.selector);
        vm.prank(AGENT);
        wallet.swap(TOKEN, 1 * ETH, 1);
        // The owner can put an agent back.
        vm.prank(OWNER);
        wallet.setAgent(AGENT);
        vm.prank(AGENT);
        wallet.swap(TOKEN, 1 * ETH, 1);
    }

    function test_WeiAmountsAtDemoScale() public {
        // 0.0001 ETH trades against a 0.0002 ETH per-trade limit: amounts are wei, 18 decimals.
        vm.prank(OWNER);
        wallet.setLimits(2e14, 6e14);
        vm.prank(AGENT);
        wallet.swap(TOKEN, 1e14, 1);
        check(wallet.spentToday() == 1e14, "0.0001 ETH spent");
        vm.expectRevert(abi.encodeWithSelector(AlterVault.OverPerTradeLimit.selector, 3e14, 2e14));
        vm.prank(AGENT);
        wallet.swap(TOKEN, 3e14, 1);
    }

    function test_DepositAndWithdraw() public {
        vm.deal(STRANGER, 10 * ETH);
        vm.prank(STRANGER);
        wallet.deposit{value: 3 * ETH}();
        check(address(wallet).balance == 103 * ETH, "deposit");

        vm.prank(OWNER);
        wallet.withdraw(103 * ETH);
        check(address(wallet).balance == 0, "wallet emptied");
        check(OWNER.balance == 103 * ETH, "owner received");
    }

    function test_RevertWhen_WithdrawMoreThanBalance() public {
        vm.expectRevert(abi.encodeWithSelector(AlterVault.InsufficientBalance.selector, 101 * ETH, 100 * ETH));
        vm.prank(OWNER);
        wallet.withdraw(101 * ETH);
    }

    function test_OwnerCanWithdrawWhilePaused() public {
        vm.prank(OWNER);
        wallet.setPaused(true);
        vm.prank(OWNER);
        wallet.withdraw(1 * ETH);
    }

    // ---- sell ----

    /// A real token at the allowlisted address, held by the wallet: 500 ETH worth at 50 units per wei.
    function sellable() internal returns (MockToken token) {
        token = new MockToken();
        token.mint(address(wallet), 500 * 50 * ETH);
        vm.deal(address(router), 1000 * ETH);
        vm.prank(OWNER);
        wallet.setTokenAllowed(address(token), true);
    }

    function test_VersionTwoCanSell() public view {
        check(wallet.version() == 2, "version");
    }

    function test_AgentSellWithinLimits() public {
        MockToken token = sellable();
        vm.prank(AGENT);
        uint256 out = wallet.sell(address(token), 50 * ETH, 1);
        check(out == 1 * ETH, "ethOut is what arrived");
        check(address(wallet).balance == 101 * ETH, "balance");
        check(token.balanceOf(address(wallet)) == 500 * 50 * ETH - 50 * ETH, "tokens left");
        check(router.lastTo() == address(wallet), "paid to the wallet");
        check(wallet.spentToday() == 1 * ETH, "a sale counts against the daily cap");
    }

    function test_RevertWhen_SellCallerIsNotAgent() public {
        MockToken token = sellable();
        vm.expectRevert(AlterVault.NotAgent.selector);
        vm.prank(OWNER);
        wallet.sell(address(token), 50 * ETH, 1);
    }

    function test_RevertWhen_SellPaused() public {
        MockToken token = sellable();
        vm.prank(OWNER);
        wallet.setPaused(true);
        vm.expectRevert(AlterVault.WalletPaused.selector);
        vm.prank(AGENT);
        wallet.sell(address(token), 50 * ETH, 1);
    }

    function test_RevertWhen_SellTokenNotAllowlisted() public {
        vm.expectRevert(abi.encodeWithSelector(AlterVault.TokenNotAllowed.selector, OTHER));
        vm.prank(AGENT);
        wallet.sell(OTHER, 1, 1);
    }

    function test_RevertWhen_SellOverPerTradeLimit() public {
        MockToken token = sellable();
        // 150 ETH of tokens would bring 3 ETH, over the 2 ETH limit: nothing is sold.
        vm.expectRevert(abi.encodeWithSelector(AlterVault.OverPerTradeLimit.selector, 3 * ETH, PER_TRADE));
        vm.prank(AGENT);
        wallet.sell(address(token), 150 * ETH, 1);
        check(token.balanceOf(address(wallet)) == 500 * 50 * ETH, "tokens untouched");
    }

    function test_RevertWhen_SellOverDailyCap() public {
        MockToken token = sellable();
        vm.prank(AGENT);
        wallet.swap(TOKEN, 2 * ETH, 1);
        vm.prank(AGENT);
        wallet.sell(address(token), 100 * ETH, 1);
        // 4 spent, cap 5: a sale bringing 2 does not fit.
        vm.expectRevert(abi.encodeWithSelector(AlterVault.OverDailyCap.selector, 4 * ETH, 2 * ETH, DAILY));
        vm.prank(AGENT);
        wallet.sell(address(token), 100 * ETH, 1);
    }

    function test_RevertWhen_SellMoreThanHeld() public {
        MockToken token = sellable();
        uint256 held = 500 * 50 * ETH;
        vm.expectRevert(abi.encodeWithSelector(AlterVault.InsufficientTokenBalance.selector, address(token), held + 1, held));
        vm.prank(AGENT);
        wallet.sell(address(token), held + 1, 1);
    }

    function test_RevertWhen_SellZero() public {
        MockToken token = sellable();
        vm.expectRevert(AlterVault.ZeroAmount.selector);
        vm.prank(AGENT);
        wallet.sell(address(token), 0, 1);
    }

    function test_RevertWhen_SellRouterRejectsMinEthOut() public {
        MockToken token = sellable();
        vm.expectRevert(bytes("INSUFFICIENT_OUTPUT_AMOUNT"));
        vm.prank(AGENT);
        wallet.sell(address(token), 50 * ETH, 2 * ETH);
    }

    function test_OwnerSellIgnoresLimits() public {
        MockToken token = sellable();
        vm.prank(OWNER);
        uint256 out = wallet.ownerSell(address(token), 500 * ETH, 1);
        check(out == 10 * ETH, "ethOut");
        check(wallet.spentToday() == 0, "owner sales do not use the agent's cap");
    }

    function test_RevertWhen_AgentCallsOwnerSell() public {
        MockToken token = sellable();
        vm.expectRevert(AlterVault.NotOwner.selector);
        vm.prank(AGENT);
        wallet.ownerSell(address(token), 50 * ETH, 1);
    }

    function test_WithdrawToken() public {
        MockToken token = new MockToken();
        token.mint(address(wallet), 500);
        vm.prank(OWNER);
        wallet.withdrawToken(address(token), 200);
        check(token.balanceOf(OWNER) == 200, "owner received tokens");
        check(token.balanceOf(address(wallet)) == 300, "wallet keeps the rest");
    }
}
