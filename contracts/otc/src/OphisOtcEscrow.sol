// SPDX-License-Identifier: AGPL-3.0-only
pragma solidity 0.8.33;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {IOphisOtcEscrow} from "./interfaces/IOphisOtcEscrow.sol";
import {IWETH} from "./interfaces/IWETH.sol";

/// @notice Immutable, full-fill OTC orders. Prices and both fees are in raw units of tokenB.
/// @dev Adapted 2026-12-02 by Ophis from Swapboard v1 by Zak Cole for the Ethereum Community Foundation.
contract OphisOtcEscrow is IOphisOtcEscrow, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    uint256 public constant MAKER_FEE_BPS = 5;
    uint256 public constant TAKER_FEE_BPS = 10;
    address public immutable weth;
    address public immutable feeRecipient;
    uint256 public nextOrderId;
    mapping(uint256 orderId => Order) public orders;

    constructor(address wrappedEth, address recipient) {
        if (wrappedEth.code.length == 0) revert NotAContract(wrappedEth);
        if (recipient.code.length == 0) revert NotAContract(recipient);
        if (wrappedEth == recipient) revert InvalidFeeRecipient();
        weth = wrappedEth;
        feeRecipient = recipient;
    }

    receive() external payable {
        if (msg.sender != weth) revert NotWETH(weth, msg.sender);
    }

    /// @dev Both rates divide 10,000 exactly. Divide the price directly to floor without intermediate overflow.
    function quoteFees(uint256 price)
        public
        pure
        returns (uint256 makerFee, uint256 takerFee, uint256 makerProceeds, uint256 takerTotal)
    {
        makerFee = price / (10_000 / MAKER_FEE_BPS);
        takerFee = price / (10_000 / TAKER_FEE_BPS);
        if (price > type(uint256).max - takerFee) revert PaymentTooLarge();
        return (makerFee, takerFee, price - makerFee, price + takerFee);
    }

    function createOrder(address tokenA, uint256 amountA, address tokenB, uint256 amountB)
        external
        nonReentrant
        returns (uint256 orderId)
    {
        _validateOrder(tokenA, amountA, tokenB, amountB);
        _moveExact(IERC20(tokenA), msg.sender, address(this), amountA);
        return _recordOrder(tokenA, amountA, tokenB, amountB);
    }

    function createOrderWithEth(address tokenB, uint256 amountB)
        external
        payable
        nonReentrant
        returns (uint256 orderId)
    {
        if (msg.value == 0) revert ZeroETH();
        _validateOrder(weth, msg.value, tokenB, amountB);
        IWETH(weth).deposit{value: msg.value}();
        return _recordOrder(weth, msg.value, tokenB, amountB);
    }

    function _validateOrder(address tokenA, uint256 amountA, address tokenB, uint256 amountB) private view {
        if (tokenA == address(0) || tokenB == address(0)) revert ZeroAddress();
        if (amountA == 0 || amountB == 0) revert ZeroAmount();
        if (tokenA == tokenB) revert SameToken();
        if (tokenA.code.length == 0) revert NotAContract(tokenA);
        if (tokenB.code.length == 0) revert NotAContract(tokenB);
        quoteFees(amountB); // Reject an unrepresentable taker total before accepting a deposit.
    }

    function _recordOrder(address tokenA, uint256 amountA, address tokenB, uint256 amountB)
        private
        returns (uint256 id)
    {
        id = nextOrderId++;
        orders[id] = Order(msg.sender, true, tokenA, amountA, tokenB, amountB);
        emit OrderCreated(id, msg.sender, tokenA, amountA, tokenB, amountB);
    }

    function fillOrder(uint256 id, uint256 deadline, bytes32 expectedTermsHash) external nonReentrant {
        Order storage order = _takeReviewedOrder(id, deadline, expectedTermsHash);
        _pay(id, order, false);
        _moveExact(IERC20(order.tokenA), address(this), msg.sender, order.amountA);
        emit OrderFilled(id, msg.sender);
    }

    function fillOrderWithEth(uint256 id, uint256 deadline, bytes32 expectedTermsHash) external payable nonReentrant {
        Order storage order = _takeReviewedOrder(id, deadline, expectedTermsHash);
        if (order.tokenB != weth) revert NotWETH(weth, order.tokenB);
        _pay(id, order, true);
        _moveExact(IERC20(order.tokenA), address(this), msg.sender, order.amountA);
        emit OrderFilled(id, msg.sender);
    }

    function fillOrderUnwrap(uint256 id, uint256 deadline, bytes32 expectedTermsHash) external nonReentrant {
        Order storage order = _takeReviewedOrder(id, deadline, expectedTermsHash);
        if (order.tokenA != weth) revert NotWETH(weth, order.tokenA);
        _pay(id, order, false);
        _unwrapToCaller(order.amountA);
        emit OrderFilled(id, msg.sender);
    }

    function _takeReviewedOrder(uint256 id, uint256 deadline, bytes32 expectedTermsHash)
        private
        returns (Order storage order)
    {
        // The taker supplies a Unix deadline, as in Swapboard v1.
        // forge-lint: disable-next-line(block-timestamp)
        if (deadline != 0 && block.timestamp > deadline) revert DeadlineExpired();
        order = _activeOrder(id);
        bytes32 terms = keccak256(
            abi.encode(
                block.chainid, address(this), id, order.maker, order.tokenA, order.amountA, order.tokenB, order.amountB
            )
        );
        if (terms != expectedTermsHash) revert OrderTermsMismatch(id);
        order.active = false;
    }

    function _activeOrder(uint256 id) private view returns (Order storage order) {
        order = orders[id];
        if (order.maker == address(0)) revert OrderNotFound(id);
        if (!order.active) revert OrderNotActive(id);
    }

    function _pay(uint256 id, Order storage order, bool payWithEth) private {
        (uint256 makerFee, uint256 takerFee, uint256 net, uint256 total) = quoteFees(order.amountB);
        address payer = msg.sender;
        if (payWithEth) {
            if (msg.value != total) revert ETHAmountMismatch(total, msg.value);
            IWETH(weth).deposit{value: total}();
            payer = address(this);
        }
        IERC20 token = IERC20(order.tokenB);
        _moveExact(token, payer, order.maker, net);
        if (makerFee + takerFee != 0) _moveExact(token, payer, feeRecipient, makerFee + takerFee);
        emit FeesPaid(id, address(token), makerFee, takerFee);
    }

    function cancelOrder(uint256 id) external nonReentrant {
        Order storage order = _cancel(id);
        IERC20 token = IERC20(order.tokenA);
        uint256 beforeBalance = token.balanceOf(address(this));
        token.safeTransfer(msg.sender, order.amountA);
        // Keep refunds available if an issuer starts taxing receipts, without spending other makers' deposits.
        _checkDebit(token, address(this), beforeBalance, order.amountA);
        emit OrderCanceled(id);
    }

    function cancelOrderUnwrap(uint256 id) external nonReentrant {
        Order storage order = _cancel(id);
        if (order.tokenA != weth) revert NotWETH(weth, order.tokenA);
        _unwrapToCaller(order.amountA);
        emit OrderCanceled(id);
    }

    function _cancel(uint256 id) private returns (Order storage order) {
        order = _activeOrder(id);
        if (msg.sender != order.maker) revert NotMaker(id, msg.sender, order.maker);
        order.active = false;
    }

    function _unwrapToCaller(uint256 amount) private {
        IWETH(weth).withdraw(amount);
        (bool success,) = payable(msg.sender).call{value: amount}("");
        if (!success) revert ETHTransferFailed(msg.sender);
    }

    function _moveExact(IERC20 token, address payer, address recipient, uint256 amount) private {
        uint256 payerBefore = token.balanceOf(payer);
        uint256 recipientBefore = token.balanceOf(recipient);
        if (payer == address(this)) token.safeTransfer(recipient, amount);
        else token.safeTransferFrom(payer, recipient, amount);
        // A self-fill, or a fee paid by the Safe, has zero net movement on that transfer.
        _checkDebit(token, payer, payerBefore, payer == recipient ? 0 : amount);
        if (payer != recipient) {
            uint256 afterBalance = token.balanceOf(recipient);
            if (afterBalance < recipientBefore || afterBalance - recipientBefore != amount) revert InexactTransfer();
        }
    }

    function _checkDebit(IERC20 token, address payer, uint256 beforeBalance, uint256 amount) private view {
        uint256 afterBalance = token.balanceOf(payer);
        if (afterBalance > beforeBalance || beforeBalance - afterBalance != amount) revert InexactTransfer();
    }

    function getOrder(uint256 id) external view returns (Order memory) {
        return orders[id];
    }

    function getOrders(uint256[] calldata ids) external view returns (Order[] memory result) {
        result = new Order[](ids.length);
        for (uint256 i; i < ids.length; ++i) {
            result[i] = orders[ids[i]];
        }
    }

    function canFill(uint256 id) external view returns (bool) {
        return orders[id].active;
    }
}
