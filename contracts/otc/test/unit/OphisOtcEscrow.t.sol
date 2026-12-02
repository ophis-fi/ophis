// SPDX-License-Identifier: AGPL-3.0-only
pragma solidity 0.8.33;

import {reviewedTerms} from "../ReviewedTerms.sol";

import {OtcFixture} from "./OtcFixtures.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IOphisOtcEscrow as Desk} from "../../src/interfaces/IOphisOtcEscrow.sol";
import {OphisOtcEscrow} from "../../src/OphisOtcEscrow.sol";
import {DeployOphisOtcEscrow} from "../../script/DeployOphisOtcEscrow.s.sol";

contract OphisOtcEscrowTest is OtcFixture {
    function testFuzz_fillConservesGrossAndFees(uint128 rawPrice, uint128 rawSize) public {
        uint256 price = bound(rawPrice, 1, type(uint128).max);
        uint256 size = bound(rawSize, 1, type(uint128).max);
        uint256 makerFee = price * 5 / 10_000;
        uint256 takerFee = price * 10 / 10_000;
        uint256 id = _create(MAKER, size, price);
        bytes32 terms = reviewedTerms(board, id);
        _fund(TAKER, price + takerFee);
        vm.expectEmit(true, true, false, true, address(board));
        emit Desk.FeesPaid(id, address(payment), makerFee, takerFee);
        vm.prank(TAKER);
        board.fillOrder(id, block.timestamp, terms);
        assertEq(payment.balanceOf(MAKER), price - makerFee);
        assertEq(payment.balanceOf(safe), makerFee + takerFee);
        assertEq(payment.balanceOf(TAKER), 0);
        assertEq(payment.allowance(TAKER, address(board)), 0);
        assertEq(offered.balanceOf(TAKER), size);
        assertFalse(board.canFill(id));
    }

    function testFuzz_quoteAcrossUint256(uint256 rawPrice) public view {
        uint256 limit = type(uint256).max - type(uint256).max / 1001;
        uint256 price = bound(rawPrice, 0, limit);
        _quote(price, Math.mulDiv(price, 5, 10_000), Math.mulDiv(price, 10, 10_000));
    }

    function test_roundingAndMaximumOrder() public {
        _quote(999, 0, 0);
        _quote(1000, 0, 1);
        _quote(1999, 0, 1);
        _quote(2000, 1, 2);
        // floor(p * 1001 / 1000) <= M iff p <= M - floor(M / 1001).
        uint256 limit = type(uint256).max - type(uint256).max / 1001;
        (,,, uint256 total) = board.quoteFees(limit);
        assertEq(total, type(uint256).max);
        _create(MAKER, 1, limit);
        vm.expectRevert(Desk.PaymentTooLarge.selector);
        board.quoteFees(limit + 1);
        vm.expectRevert(Desk.PaymentTooLarge.selector);
        board.createOrder(address(offered), 1, address(payment), type(uint256).max);
        assertEq(board.nextOrderId(), 1);
    }

    function _quote(uint256 price, uint256 m, uint256 t) private view {
        (uint256 makerFee, uint256 takerFee, uint256 proceeds, uint256 total) = board.quoteFees(price);
        assertEq(makerFee, m);
        assertEq(takerFee, t);
        assertEq(proceeds + m, price);
        assertEq(total - price, t);
    }

    function test_feeFailureRestoresOrderAndFirstPayment() public {
        uint256 id = _create(MAKER, 5, 100_000);
        bytes32 terms = reviewedTerms(board, id);
        _fund(TAKER, 100_100);
        vm.startPrank(TAKER);
        payment.approve(address(board), 100_000);
        vm.expectRevert(
            abi.encodeWithSignature("ERC20InsufficientAllowance(address,uint256,uint256)", address(board), 50, 150)
        );
        board.fillOrder(id, 0, terms);
        vm.stopPrank();
        assertTrue(board.canFill(id));
        assertEq(payment.balanceOf(MAKER), 0);
        assertEq(payment.balanceOf(safe), 0);
        assertEq(payment.balanceOf(TAKER), 100_100);
        assertEq(payment.allowance(TAKER, address(board)), 100_000);
        assertEq(offered.balanceOf(address(board)), 5);
    }

    function test_makerOnlyCancelExpiryAndFinality() public {
        uint256 id = _create(MAKER, 100, 100_000);
        bytes32 terms = reviewedTerms(board, id);
        vm.prank(TAKER);
        vm.expectRevert(abi.encodeWithSelector(Desk.NotMaker.selector, id, TAKER, MAKER));
        board.cancelOrder(id);
        vm.warp(500);
        vm.expectRevert(Desk.DeadlineExpired.selector);
        board.fillOrder(id, 499, terms);
        vm.prank(MAKER);
        board.cancelOrder(id);
        assertEq(offered.balanceOf(MAKER), 100);
        assertEq(payment.balanceOf(safe), 0);
        vm.expectRevert(abi.encodeWithSelector(Desk.OrderNotActive.selector, id));
        board.fillOrder(id, 0, terms);
        vm.expectRevert(abi.encodeWithSelector(Desk.OrderNotFound.selector, id + 1));
        board.cancelOrder(id + 1);
    }

    function test_taxedDepositAndPaymentRejected() public {
        offered.mint(MAKER, 100);
        offered.setTaxes(1, 0);
        vm.startPrank(MAKER);
        offered.approve(address(board), 100);
        vm.expectRevert(Desk.InexactTransfer.selector);
        board.createOrder(address(offered), 100, address(payment), 10_000);
        vm.stopPrank();
        assertEq(board.nextOrderId(), 0);
        offered.setTaxes(0, 0);
        uint256 id = _create(MAKER, 100, 10_000);
        bytes32 terms = reviewedTerms(board, id);
        _fund(TAKER, 10_010);
        payment.setTaxes(1, 0);
        vm.prank(TAKER);
        vm.expectRevert(Desk.InexactTransfer.selector);
        board.fillOrder(id, 0, terms);
        assertEq(payment.balanceOf(safe), 0);
        assertTrue(board.canFill(id));
    }

    function test_refundAfterIssuerTaxPreservesOtherMakerDeposit() public {
        uint256 id = _create(MAKER, 100, 10_000);
        _create(TAKER, 150, 25);
        offered.setTaxes(0, 1);
        vm.prank(MAKER);
        vm.expectRevert(Desk.InexactTransfer.selector);
        board.cancelOrder(id);
        assertEq(offered.balanceOf(address(board)), 250);
        offered.setTaxes(1, 0);
        vm.prank(MAKER);
        board.cancelOrder(id);
        assertEq(offered.balanceOf(MAKER), 99);
        assertEq(offered.balanceOf(address(board)), 150);
    }

    function test_selfFillAndFeeRecipientAsParty() public {
        uint256 id = _create(MAKER, 1, 100_000);
        bytes32 terms = reviewedTerms(board, id);
        _fund(MAKER, 100_100);
        vm.prank(MAKER);
        board.fillOrder(id, 0, terms);
        assertEq(payment.balanceOf(safe), 150);
        assertEq(payment.balanceOf(MAKER), 99_950);
        id = _create(safe, 1, 100_000);
        terms = reviewedTerms(board, id);
        _fund(TAKER, 100_100);
        vm.prank(TAKER);
        board.fillOrder(id, 0, terms);
        assertEq(payment.balanceOf(safe), 100_250);
        id = _create(MAKER, 1, 100_000);
        terms = reviewedTerms(board, id);
        vm.startPrank(safe);
        payment.approve(address(board), 100_100);
        board.fillOrder(id, 0, terms);
        vm.stopPrank();
        assertEq(payment.balanceOf(safe), 300);
    }

    function test_unwrapFillAndFailedNativeDelivery() public {
        vm.deal(MAKER, 1 ether);
        vm.prank(MAKER);
        uint256 id = board.createOrderWithEth{value: 1 ether}(address(payment), 100_000);
        bytes32 terms = reviewedTerms(board, id);
        _fund(address(this), 100_100);
        vm.expectRevert(abi.encodeWithSelector(Desk.ETHTransferFailed.selector, address(this)));
        board.fillOrderUnwrap(id, 0, terms);
        assertTrue(board.canFill(id));
        assertEq(payment.balanceOf(safe), 0);
        _fund(TAKER, 100_100);
        uint256 beforeBalance = TAKER.balance;
        vm.prank(TAKER);
        board.fillOrderUnwrap(id, 0, terms);
        assertEq(TAKER.balance - beforeBalance, 1 ether);
        assertEq(payment.balanceOf(MAKER), 99_950);
        assertEq(payment.balanceOf(safe), 150);
    }

    function test_nativeFillRequiresExactValueIncludingTakerFee() public {
        offered.mint(MAKER, 1);
        vm.startPrank(MAKER);
        offered.approve(address(board), 1);
        uint256 id = board.createOrder(address(offered), 1, address(wrapped), 1 ether);
        bytes32 terms = reviewedTerms(board, id);
        vm.stopPrank();
        vm.deal(TAKER, 2 ether);
        vm.startPrank(TAKER);
        vm.expectRevert(abi.encodeWithSelector(Desk.ETHAmountMismatch.selector, 1.001 ether, 1 ether));
        board.fillOrderWithEth{value: 1 ether}(id, 0, terms);
        board.fillOrderWithEth{value: 1.001 ether}(id, 0, terms);
        vm.stopPrank();
        assertEq(wrapped.balanceOf(safe), 0.0015 ether);
        assertEq(wrapped.balanceOf(MAKER), 0.9995 ether);
        assertEq(wrapped.balanceOf(address(board)), 0);
    }

    function test_nativePayoutIsLimitedToOneAuthorizedOrder() public {
        address secondMaker = address(0xBEA);
        vm.deal(MAKER, 1 ether);
        vm.deal(secondMaker, 2 ether);
        vm.prank(MAKER);
        uint256 first = board.createOrderWithEth{value: 1 ether}(address(payment), 10_000);
        bytes32 terms = reviewedTerms(board, first);
        vm.prank(secondMaker);
        uint256 second = board.createOrderWithEth{value: 2 ether}(address(payment), 20_000);
        vm.prank(TAKER);
        vm.expectRevert(abi.encodeWithSelector(Desk.NotMaker.selector, first, TAKER, MAKER));
        board.cancelOrderUnwrap(first);
        _fund(TAKER, 10_010);
        uint256 beforeBalance = TAKER.balance;
        vm.prank(TAKER);
        board.fillOrderUnwrap(first, 0, terms);
        assertEq(TAKER.balance - beforeBalance, 1 ether);
        vm.expectRevert(abi.encodeWithSelector(Desk.OrderNotActive.selector, first));
        board.fillOrderUnwrap(first, 0, terms);
        assertEq(wrapped.balanceOf(address(board)), 2 ether);
        vm.prank(secondMaker);
        board.cancelOrderUnwrap(second);
        assertEq(secondMaker.balance, 2 ether);
        assertEq(payment.balanceOf(safe), 15);
    }

    function test_invalidOrderAndDeploymentInputs() public {
        vm.expectRevert(Desk.SameToken.selector);
        board.createOrder(address(offered), 1, address(offered), 1);
        vm.expectRevert(Desk.ZeroAmount.selector);
        board.createOrder(address(offered), 1, address(payment), 0);
        vm.expectRevert(abi.encodeWithSelector(Desk.NotAContract.selector, MAKER));
        new OphisOtcEscrow(address(wrapped), MAKER);
        vm.expectRevert(Desk.InvalidFeeRecipient.selector);
        new OphisOtcEscrow(address(wrapped), address(wrapped));
        DeployOphisOtcEscrow script = new DeployOphisOtcEscrow();
        vm.chainId(31337);
        vm.expectRevert("Ethereum mainnet required");
        script.run();
    }
}
