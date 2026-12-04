// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AlterWallet} from "../contracts/AlterWallet.sol";

/// The cheatcodes these tests use (Foundry-compatible, provided by Hardhat 3).
interface Vm {
    function prank(address sender) external;
    function deal(address who, uint256 newBalance) external;
    function warp(uint256 timestamp) external;
    function etch(address who, bytes calldata code) external;
    function expectRevert(bytes calldata data) external;
    function expectRevert(bytes4 data) external;
}

/// Stands in for the SaucerSwap router: pays out nothing, reports 50 units of
/// token per tinybar, and reverts like the real one when the minimum is not met.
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
}

/// Stands in for the HTS system contract at 0x167.
contract MockHts {
    function associateToken(address, address token) external pure returns (int64) {
        if (token == address(0xBAD)) return 167; // INVALID_TOKEN_ID
        if (token == address(0xA550C)) return 194; // TOKEN_ALREADY_ASSOCIATED_TO_ACCOUNT
        return 22; // SUCCESS
    }
}

contract MockToken {
    mapping(address => uint256) public balanceOf;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        return true;
    }
}

contract AlterWalletTest {
    Vm internal constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    address internal constant OWNER = address(0x0A11CE);
    address internal constant AGENT = address(0xA6E47);
    address internal constant STRANGER = address(0x5712A);
    address internal constant WHBAR = address(0x3AD2);
    address internal constant SAUCE = address(0x5A0CE);
    address internal constant OTHER = address(0x07E2);

    uint256 internal constant HBAR = 1e8;
    uint256 internal constant PER_TRADE = 2 * HBAR;
    uint256 internal constant DAILY = 5 * HBAR;

    MockRouter internal router;
    AlterWallet internal wallet;

    function setUp() public {
        vm.etch(address(0x167), address(new MockHts()).code);
        vm.warp(1_800_000_000);
        router = new MockRouter();
        wallet = new AlterWallet(OWNER, AGENT, address(router), WHBAR, PER_TRADE, DAILY);
        vm.deal(address(wallet), 100 * HBAR);
        vm.prank(OWNER);
        wallet.setTokenAllowed(SAUCE, true);
    }

    function check(bool ok, string memory what) internal pure {
        require(ok, what);
    }

    // ---- swap: happy path ----

    function test_AgentSwapWithinLimits() public {
        vm.prank(AGENT);
        uint256 out = wallet.swap(SAUCE, 1 * HBAR, 1);
        check(out == 50 * HBAR, "amountOut");
        check(router.lastValue() == 1 * HBAR, "router value");
        check(router.lastTokenOut() == SAUCE, "path");
        check(router.lastTo() == address(wallet), "recipient is the wallet");
        check(wallet.spentToday() == 1 * HBAR, "spentToday");
        check(wallet.remainingToday() == DAILY - 1 * HBAR, "remainingToday");
        check(address(wallet).balance == 99 * HBAR, "balance");
    }

    function test_SwapAtExactlyThePerTradeLimit() public {
        vm.prank(AGENT);
        wallet.swap(SAUCE, PER_TRADE, 1);
        check(wallet.spentToday() == PER_TRADE, "spentToday");
    }

    // ---- swap: every revert path ----

    function test_RevertWhen_CallerIsNotAgent() public {
        vm.expectRevert(AlterWallet.NotAgent.selector);
        vm.prank(STRANGER);
        wallet.swap(SAUCE, 1 * HBAR, 1);
    }

    function test_RevertWhen_OwnerCallsAgentSwap() public {
        vm.expectRevert(AlterWallet.NotAgent.selector);
        vm.prank(OWNER);
        wallet.swap(SAUCE, 1 * HBAR, 1);
    }

    function test_RevertWhen_Paused() public {
        vm.prank(OWNER);
        wallet.setPaused(true);
        vm.expectRevert(AlterWallet.WalletPaused.selector);
        vm.prank(AGENT);
        wallet.swap(SAUCE, 1 * HBAR, 1);
    }

    function test_UnpauseRestoresTrading() public {
        vm.prank(OWNER);
        wallet.setPaused(true);
        vm.prank(OWNER);
        wallet.setPaused(false);
        vm.prank(AGENT);
        wallet.swap(SAUCE, 1 * HBAR, 1);
    }

    function test_RevertWhen_TokenNotAllowlisted() public {
        vm.expectRevert(abi.encodeWithSelector(AlterWallet.TokenNotAllowed.selector, OTHER));
        vm.prank(AGENT);
        wallet.swap(OTHER, 1 * HBAR, 1);
    }

    function test_RevertWhen_TokenRemovedFromAllowlist() public {
        vm.prank(OWNER);
        wallet.setTokenAllowed(SAUCE, false);
        vm.expectRevert(abi.encodeWithSelector(AlterWallet.TokenNotAllowed.selector, SAUCE));
        vm.prank(AGENT);
        wallet.swap(SAUCE, 1 * HBAR, 1);
    }

    function test_RevertWhen_OverPerTradeLimit() public {
        vm.expectRevert(abi.encodeWithSelector(AlterWallet.OverPerTradeLimit.selector, PER_TRADE + 1, PER_TRADE));
        vm.prank(AGENT);
        wallet.swap(SAUCE, PER_TRADE + 1, 1);
    }

    function test_RevertWhen_OverDailyCap() public {
        vm.prank(AGENT);
        wallet.swap(SAUCE, 2 * HBAR, 1);
        vm.prank(AGENT);
        wallet.swap(SAUCE, 2 * HBAR, 1);
        // 4 spent, cap 5: 2 more does not fit, 1 more does.
        vm.expectRevert(abi.encodeWithSelector(AlterWallet.OverDailyCap.selector, 4 * HBAR, 2 * HBAR, DAILY));
        vm.prank(AGENT);
        wallet.swap(SAUCE, 2 * HBAR, 1);
        vm.prank(AGENT);
        wallet.swap(SAUCE, 1 * HBAR, 1);
        check(wallet.remainingToday() == 0, "cap used up");
    }

    function test_DailyCapResetsOnTheNextDay() public {
        vm.prank(AGENT);
        wallet.swap(SAUCE, 2 * HBAR, 1);
        vm.prank(AGENT);
        wallet.swap(SAUCE, 2 * HBAR, 1);
        vm.warp(1_800_000_000 + 1 days);
        check(wallet.spentToday() == 0, "new day starts at zero");
        vm.prank(AGENT);
        wallet.swap(SAUCE, 2 * HBAR, 1);
        check(wallet.spentToday() == 2 * HBAR, "spentToday after reset");
    }

    function test_RevertWhen_ZeroAmount() public {
        vm.expectRevert(AlterWallet.ZeroAmount.selector);
        vm.prank(AGENT);
        wallet.swap(SAUCE, 0, 1);
    }

    function test_RevertWhen_WalletBalanceTooLow() public {
        vm.deal(address(wallet), HBAR / 2);
        vm.expectRevert(abi.encodeWithSelector(AlterWallet.InsufficientBalance.selector, 1 * HBAR, HBAR / 2));
        vm.prank(AGENT);
        wallet.swap(SAUCE, 1 * HBAR, 1);
    }

    function test_RevertWhen_RouterRejectsMinAmountOut() public {
        vm.expectRevert(bytes("INSUFFICIENT_OUTPUT_AMOUNT"));
        vm.prank(AGENT);
        wallet.swap(SAUCE, 1 * HBAR, 51 * HBAR);
    }

    function test_FailedSwapDoesNotCountTowardsTheCap() public {
        vm.prank(AGENT);
        try wallet.swap(SAUCE, 1 * HBAR, 51 * HBAR) {
            revert("expected a revert");
        } catch {}
        check(wallet.spentToday() == 0, "nothing spent");
    }

    // ---- ownerSwap ----

    function test_OwnerSwapIgnoresPerTradeLimitAndDailyCap() public {
        vm.prank(OWNER);
        uint256 out = wallet.ownerSwap(SAUCE, 20 * HBAR, 1);
        check(out == 1000 * HBAR, "amountOut");
        check(wallet.spentToday() == 0, "owner swaps do not use the agent's daily cap");
    }

    function test_RevertWhen_OwnerSwapTokenNotAllowlisted() public {
        vm.expectRevert(abi.encodeWithSelector(AlterWallet.TokenNotAllowed.selector, OTHER));
        vm.prank(OWNER);
        wallet.ownerSwap(OTHER, 1 * HBAR, 1);
    }

    function test_RevertWhen_AgentCallsOwnerSwap() public {
        vm.expectRevert(AlterWallet.NotOwner.selector);
        vm.prank(AGENT);
        wallet.ownerSwap(SAUCE, 1 * HBAR, 1);
    }

    // ---- owner controls ----

    function test_RevertWhen_NonOwnerUsesOwnerControls() public {
        vm.expectRevert(AlterWallet.NotOwner.selector);
        vm.prank(AGENT);
        wallet.setPaused(true);

        vm.expectRevert(AlterWallet.NotOwner.selector);
        vm.prank(AGENT);
        wallet.setLimits(1000 * HBAR, 1000 * HBAR);

        vm.expectRevert(AlterWallet.NotOwner.selector);
        vm.prank(AGENT);
        wallet.setTokenAllowed(OTHER, true);

        vm.expectRevert(AlterWallet.NotOwner.selector);
        vm.prank(AGENT);
        wallet.setAgent(AGENT);

        vm.expectRevert(AlterWallet.NotOwner.selector);
        vm.prank(AGENT);
        wallet.withdraw(1);

        vm.expectRevert(AlterWallet.NotOwner.selector);
        vm.prank(AGENT);
        wallet.withdrawToken(SAUCE, 1);
    }

    function test_SetLimitsTakesEffect() public {
        vm.prank(OWNER);
        wallet.setLimits(10 * HBAR, 10 * HBAR);
        vm.prank(AGENT);
        wallet.swap(SAUCE, 8 * HBAR, 1);
    }

    function test_SetAgentReplacesTheAgent() public {
        vm.prank(OWNER);
        wallet.setAgent(STRANGER);
        vm.expectRevert(AlterWallet.NotAgent.selector);
        vm.prank(AGENT);
        wallet.swap(SAUCE, 1 * HBAR, 1);
        vm.prank(STRANGER);
        wallet.swap(SAUCE, 1 * HBAR, 1);
    }

    function test_AllowingATokenAssociatesIt() public {
        vm.prank(OWNER);
        wallet.setTokenAllowed(address(0xA550C), true); // already associated: fine
        check(wallet.allowedToken(address(0xA550C)), "allowed");
    }

    function test_RevertWhen_AssociationFails() public {
        vm.expectRevert(abi.encodeWithSelector(AlterWallet.AssociationFailed.selector, int64(167)));
        vm.prank(OWNER);
        wallet.setTokenAllowed(address(0xBAD), true);
    }

    function test_DepositAndWithdraw() public {
        vm.deal(STRANGER, 10 * HBAR);
        vm.prank(STRANGER);
        wallet.deposit{value: 3 * HBAR}();
        check(address(wallet).balance == 103 * HBAR, "deposit");

        vm.prank(OWNER);
        wallet.withdraw(103 * HBAR);
        check(address(wallet).balance == 0, "wallet emptied");
        check(OWNER.balance == 103 * HBAR, "owner received");
    }

    function test_RevertWhen_WithdrawMoreThanBalance() public {
        vm.expectRevert(abi.encodeWithSelector(AlterWallet.InsufficientBalance.selector, 101 * HBAR, 100 * HBAR));
        vm.prank(OWNER);
        wallet.withdraw(101 * HBAR);
    }

    function test_OwnerCanWithdrawWhilePaused() public {
        vm.prank(OWNER);
        wallet.setPaused(true);
        vm.prank(OWNER);
        wallet.withdraw(1 * HBAR);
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
