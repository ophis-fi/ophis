// SPDX-License-Identifier: AGPL-3.0-only
pragma solidity 0.8.33;

import {reviewedTerms} from "../ReviewedTerms.sol";

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {OphisOtcEscrow} from "../../src/OphisOtcEscrow.sol";
import {DeployOphisOtcEscrow} from "../../script/DeployOphisOtcEscrow.s.sol";

interface IOtcApprove {
    function approve(address spender, uint256 amount) external;
}

/// @dev Uses disposable test balances and executes the deployment script inside Foundry's fork.
contract OphisOtcMainnetTest is Test {
    address constant MAKER = address(0xA11CE);
    address constant TAKER = address(0xB0B);
    address constant USDC = 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48;
    address constant WETH = 0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2;
    address constant SAFE = 0x858f0F5eE954846D47155F5203c04aF1819eCeF8;
    OphisOtcEscrow board;

    function setUp() public {
        vm.createSelectFork(vm.envString("OTC_FORK_RPC_URL"), 26_537_143);
        board = (new DeployOphisOtcEscrow()).run();
        assertEq(board.feeRecipient(), SAFE);
        assertEq(board.weth(), WETH);
    }

    function _approve(address token, address account, uint256 amount) private {
        vm.prank(account);
        IOtcApprove(token).approve(address(board), amount);
        assertEq(IERC20(token).allowance(account, address(board)), amount);
    }

    function _trade(address offered, uint256 size, address payment, uint256 price) private {
        IERC20 a = IERC20(offered);
        IERC20 b = IERC20(payment);
        uint256 total = price + price * 10 / 10_000;
        uint256 net = price - price * 5 / 10_000;
        deal(offered, MAKER, size);
        deal(payment, TAKER, total);
        uint256 makerBefore = b.balanceOf(MAKER);
        uint256 takerBefore = a.balanceOf(TAKER);
        uint256 safeBefore = b.balanceOf(SAFE);
        _approve(offered, MAKER, size);
        vm.prank(MAKER);
        uint256 id = board.createOrder(offered, size, payment, price);
        vm.prank(MAKER);
        board.cancelOrder(id);
        assertEq(a.balanceOf(MAKER), size);
        assertEq(b.balanceOf(SAFE), safeBefore);
        _approve(offered, MAKER, size);
        vm.prank(MAKER);
        id = board.createOrder(offered, size, payment, price);
        bytes32 terms = reviewedTerms(board, id);
        _approve(payment, TAKER, total);
        vm.prank(TAKER);
        board.fillOrder(id, block.timestamp + 180, terms);
        assertEq(a.balanceOf(TAKER) - takerBefore, size);
        assertEq(b.balanceOf(MAKER) - makerBefore, net);
        assertEq(b.balanceOf(SAFE) - safeBefore, total - net);
        assertEq(b.balanceOf(TAKER), 0);
        assertEq(b.allowance(TAKER, address(board)), 0);
        assertEq(a.balanceOf(address(board)), 0);
    }

    function _both(address token, uint256 amount) private {
        _trade(token, amount, USDC, 100_000e6);
        _trade(USDC, 100_000e6, token, amount);
    }

    function test_WETH_USDC() public {
        _both(WETH, 1 ether);
    }

    function test_DAI() public {
        _both(0x6B175474E89094C44Da98b954EedeAC495271d0F, 5e18);
    }

    function test_USDT() public {
        _both(0xdAC17F958D2ee523a2206206994597C13D831ec7, 5e6);
    }

    function test_XAUt() public {
        _both(0x68749665FF8D2d112Fa859AA293F07A622782F38, 5e6);
    }

    function test_PAXG() public {
        _both(0x45804880De22913dAFE09f4980848ECE6EcbAf78, 5e18);
    }

    function test_cbBTC() public {
        _both(0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf, 5e8);
    }

    function test_kBTC() public {
        _both(0x73E0C0d45E048D25Fc26Fa3159b0aA04BfA4Db98, 5e8);
    }

    function test_WBTC() public {
        _both(0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599, 5e8);
    }

    function test_ZCHF() public {
        _both(0xB58E61C3098d85632Df34EecfB899A1Ed80921cB, 5e18);
    }

    function test_EURC() public {
        _both(0x1aBaEA1f7C830bD89Acc67eC4af516284b1bC33c, 5e6);
    }

    function test_nativeSettlementAndRefund() public {
        deal(USDC, MAKER, 1e6);
        _approve(USDC, MAKER, 1e6);
        vm.prank(MAKER);
        uint256 id = board.createOrder(USDC, 1e6, WETH, 1 ether);
        bytes32 terms = reviewedTerms(board, id);
        uint256 safeBefore = IERC20(WETH).balanceOf(SAFE);
        uint256 makerBefore = IERC20(WETH).balanceOf(MAKER);
        vm.deal(TAKER, 1.001 ether);
        vm.prank(TAKER);
        board.fillOrderWithEth{value: 1.001 ether}(id, block.timestamp, terms);
        assertEq(IERC20(WETH).balanceOf(SAFE) - safeBefore, 0.0015 ether);
        assertEq(IERC20(WETH).balanceOf(MAKER) - makerBefore, 0.9995 ether);
        assertEq(IERC20(USDC).balanceOf(TAKER), 1e6);
        vm.deal(MAKER, 1 ether);
        vm.prank(MAKER);
        id = board.createOrderWithEth{value: 1 ether}(USDC, 1e6);
        vm.prank(MAKER);
        board.cancelOrderUnwrap(id);
        assertEq(MAKER.balance, 1 ether);
    }
}
