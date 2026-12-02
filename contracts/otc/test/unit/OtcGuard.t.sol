// SPDX-License-Identifier: AGPL-3.0-only
pragma solidity 0.8.33;

import {reviewedTerms} from "../ReviewedTerms.sol";

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {OphisOtcEscrow} from "../../src/OphisOtcEscrow.sol";
import {OtcFixture} from "./OtcFixtures.sol";

contract ObservableEscrow is OphisOtcEscrow {
    constructor(address weth, address safe) OphisOtcEscrow(weth, safe) {}

    function guardEntered() external view returns (bool) {
        return _reentrancyGuardEntered();
    }
}

/// @dev Observe the transient lock during ordinary token calls without changing escrow behavior.
contract GuardObserver is ERC20 {
    ObservableEscrow immutable desk;
    uint256 public guardedTransfers;

    constructor(ObservableEscrow escrow, address holder) ERC20("Observer", "OBS") {
        desk = escrow;
        _mint(holder, 3);
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0)) {
            require(desk.guardEntered(), "unguarded token movement");
            ++guardedTransfers;
        }
        super._update(from, to, value);
    }
}

contract OtcGuardTest is OtcFixture {
    function test_lockCoversDepositFillAndRefund() public {
        ObservableEscrow observed = new ObservableEscrow(address(wrapped), safe);
        GuardObserver token = new GuardObserver(observed, MAKER);
        vm.startPrank(MAKER);
        token.approve(address(observed), 3);
        uint256 first = observed.createOrder(address(token), 1, address(payment), 10_000);
        bytes32 terms = reviewedTerms(observed, first);
        uint256 second = observed.createOrder(address(token), 2, address(payment), 20_000);
        observed.cancelOrder(second);
        vm.stopPrank();
        payment.mint(TAKER, 10_010);
        vm.startPrank(TAKER);
        payment.approve(address(observed), 10_010);
        observed.fillOrder(first, 0, terms);
        vm.stopPrank();
        assertEq(token.guardedTransfers(), 4);
        assertFalse(observed.guardEntered());
    }
}
