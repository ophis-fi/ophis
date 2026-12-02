// SPDX-License-Identifier: AGPL-3.0-only
pragma solidity 0.8.33;

import {reviewedTerms} from "../ReviewedTerms.sol";

import {Test} from "forge-std/Test.sol";
import {OtcFixture, TestToken} from "./OtcFixtures.sol";
import {OphisOtcEscrow} from "../../src/OphisOtcEscrow.sol";
import {IOphisOtcEscrow} from "../../src/interfaces/IOphisOtcEscrow.sol";

contract OtcHandler is Test {
    OphisOtcEscrow internal immutable board;
    TestToken internal immutable offered;
    TestToken internal immutable payment;
    uint256[] internal openIds;
    uint256 public openPrincipal;
    uint256 public collectedFees;
    address private constant TAKER = address(0xB0B);

    constructor(OphisOtcEscrow desk, TestToken tokenA, TestToken tokenB) {
        board = desk;
        offered = tokenA;
        payment = tokenB;
    }

    function open(bool otherMaker, uint96 rawSize, uint96 rawPrice) public {
        address maker = otherMaker ? address(0xA11CE) : address(0xBEA);
        uint256 size = uint256(rawSize) + 1;
        uint256 price = uint256(rawPrice) + 1;
        offered.mint(maker, size);
        vm.startPrank(maker);
        offered.approve(address(board), size);
        openIds.push(board.createOrder(address(offered), size, address(payment), price));
        vm.stopPrank();
        openPrincipal += size;
    }

    function close(bool fill, uint256 seed) public {
        if (openIds.length == 0) open(false, 20, 10_000);
        uint256 index = seed % openIds.length;
        uint256 id = openIds[index];
        IOphisOtcEscrow.Order memory order = board.getOrder(id);
        if (fill) {
            bytes32 terms = reviewedTerms(board, id);
            uint256 fee = order.amountB * 10 / 10_000;
            uint256 total = order.amountB + fee;
            payment.mint(TAKER, total);
            vm.startPrank(TAKER);
            payment.approve(address(board), total);
            board.fillOrder(id, 0, terms);
            vm.stopPrank();
            collectedFees += fee + order.amountB * 5 / 10_000;
        } else {
            vm.prank(order.maker);
            board.cancelOrder(id);
        }
        openPrincipal -= order.amountA;
        openIds[index] = openIds[openIds.length - 1];
        openIds.pop();
    }
}

contract OphisOtcInvariantTest is OtcFixture {
    OtcHandler internal handler;

    function setUp() public override {
        super.setUp();
        handler = new OtcHandler(board, offered, payment);
        targetContract(address(handler));
        bytes4[] memory actions = new bytes4[](2);
        actions[0] = handler.open.selector;
        actions[1] = handler.close.selector;
        targetSelector(FuzzSelector(address(handler), actions));
    }

    function invariant_escrowAndTreasuryMatchSettlementHistory() public view {
        assertEq(offered.balanceOf(address(board)), handler.openPrincipal());
        assertEq(payment.balanceOf(address(board)), 0);
        assertEq(payment.balanceOf(safe), handler.collectedFees());
    }
}
