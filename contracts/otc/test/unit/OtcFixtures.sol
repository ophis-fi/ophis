// SPDX-License-Identifier: AGPL-3.0-only
pragma solidity 0.8.33;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Test} from "forge-std/Test.sol";
import {OphisOtcEscrow} from "../../src/OphisOtcEscrow.sol";

contract TestToken is ERC20 {
    uint256 public receiptTax;
    uint256 public senderTax;

    constructor() ERC20("Test", "TEST") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function setTaxes(uint256 receipt, uint256 sender) external {
        receiptTax = receipt;
        senderTax = sender;
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0)) {
            if (senderTax != 0) super._update(from, address(0), senderTax);
            if (receiptTax != 0) {
                super._update(from, address(0), receiptTax);
                value -= receiptTax;
            }
        }
        super._update(from, to, value);
    }
}

contract TestWeth is ERC20 {
    constructor() ERC20("Wrapped Ether", "WETH") {}

    function deposit() external payable {
        _mint(msg.sender, msg.value);
    }

    function withdraw(uint256 value) external {
        _burn(msg.sender, value);
        (bool success,) = payable(msg.sender).call{value: value}("");
        require(success);
    }
}

contract FeeSink {}

abstract contract OtcFixture is Test {
    address internal constant MAKER = address(0xA11CE);
    address internal constant TAKER = address(0xB0B);
    TestToken internal offered;
    TestToken internal payment;
    TestWeth internal wrapped;
    address internal safe;
    OphisOtcEscrow internal board;

    function setUp() public virtual {
        offered = new TestToken();
        payment = new TestToken();
        wrapped = new TestWeth();
        safe = address(new FeeSink());
        board = new OphisOtcEscrow(address(wrapped), safe);
    }

    function _create(address maker, uint256 amount, uint256 price) internal returns (uint256 id) {
        offered.mint(maker, amount);
        vm.startPrank(maker);
        offered.approve(address(board), amount);
        id = board.createOrder(address(offered), amount, address(payment), price);
        vm.stopPrank();
    }

    function _fund(address taker, uint256 amount) internal {
        payment.mint(taker, amount);
        vm.prank(taker);
        payment.approve(address(board), amount);
    }
}
