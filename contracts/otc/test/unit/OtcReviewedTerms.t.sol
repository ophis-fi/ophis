// SPDX-License-Identifier: AGPL-3.0-only
pragma solidity 0.8.33;

import {OtcFixture, TestToken} from "./OtcFixtures.sol";
import {OphisOtcEscrow} from "../../src/OphisOtcEscrow.sol";
import {IOphisOtcEscrow as Desk} from "../../src/interfaces/IOphisOtcEscrow.sol";

contract OtcReviewedTermsTest is OtcFixture {
    function test_eachReviewedFieldIsBoundBeforePayment() public {
        uint256 id = _create(MAKER, 5, 10_000);
        _fund(TAKER, 10_010);
        bytes memory terms = abi.encode(
            block.chainid, address(board), id, MAKER, address(offered), uint256(5), address(payment), uint256(10_000)
        );
        vm.startPrank(TAKER);
        // Each of the eight static ABI fields occupies one 32-byte word.
        for (uint256 i = 31; i < terms.length; i += 32) {
            terms[i] ^= 0x01;
            vm.expectRevert(abi.encodeWithSelector(Desk.OrderTermsMismatch.selector, id));
            board.fillOrder(id, block.timestamp, keccak256(terms));
            terms[i] ^= 0x01;
        }
        vm.stopPrank();
        assertTrue(board.canFill(id));
        assertEq(offered.balanceOf(address(board)), 5);
        assertEq(payment.allowance(TAKER, address(board)), 10_010);
        assertEq(payment.balanceOf(TAKER), 10_010);
        assertEq(payment.balanceOf(MAKER), 0);
        assertEq(payment.balanceOf(safe), 0);
    }

    function test_nativeFillsRequireMatchingTermsBeforeWrappingOrPayment() public {
        vm.deal(MAKER, 1 ether);
        offered.mint(MAKER, 5);
        vm.startPrank(MAKER);
        offered.approve(address(board), 5);
        uint256 nativePay = board.createOrder(address(offered), 5, address(wrapped), 1 ether);
        uint256 nativeReceive = board.createOrderWithEth{value: 1 ether}(address(payment), 10_000);
        vm.stopPrank();
        _fund(TAKER, 10_010);
        vm.deal(TAKER, 1.001 ether);
        vm.startPrank(TAKER);
        vm.expectRevert(abi.encodeWithSelector(Desk.OrderTermsMismatch.selector, nativePay));
        board.fillOrderWithEth{value: 1.001 ether}(nativePay, block.timestamp, bytes32(0));
        vm.expectRevert(abi.encodeWithSelector(Desk.OrderTermsMismatch.selector, nativeReceive));
        board.fillOrderUnwrap(nativeReceive, block.timestamp, bytes32(0));
        vm.stopPrank();
        assertTrue(board.canFill(nativePay));
        assertTrue(board.canFill(nativeReceive));
        assertEq(TAKER.balance, 1.001 ether);
        assertEq(wrapped.balanceOf(address(board)), 1 ether);
        assertEq(offered.balanceOf(address(board)), 5);
        assertEq(wrapped.balanceOf(safe), 0);
        assertEq(payment.balanceOf(safe), 0);
        assertEq(payment.allowance(TAKER, address(board)), 10_010);
    }

    function test_deskEncodedTermsSettleOnLocalFixture() public {
        // Shared with the desk ABI test. All code and balances here are local mocks.
        vm.chainId(1);
        OphisOtcEscrow desk = OphisOtcEscrow(payable(0x1111111111111111111111111111111111111111));
        TestToken asset = TestToken(0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2);
        TestToken quote = TestToken(0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48);
        address maker = 0x9a50A078d80F36E38EDfAE85AfFa2B8aB458e2C9;
        vm.etch(address(desk), address(board).code);
        vm.etch(address(asset), address(offered).code);
        vm.etch(address(quote), address(payment).code);
        asset.mint(maker, 2 ether);
        vm.startPrank(maker);
        asset.approve(address(desk), 2 ether);
        uint256 id = desk.createOrder(address(asset), 2 ether, address(quote), 8_000e6);
        vm.stopPrank();
        quote.mint(TAKER, 8_008e6);
        vm.startPrank(TAKER);
        quote.approve(address(desk), 8_008e6);
        desk.fillOrder(id, block.timestamp, 0x69608849c318ce07da038cad6cee656c20ada1e5534978b9905799c42529452f);
        vm.stopPrank();
        assertEq(id, 0);
        assertEq(asset.balanceOf(TAKER), 2 ether);
        assertEq(quote.balanceOf(maker), 7_996e6);
        assertEq(quote.balanceOf(safe), 12e6);
    }
}
