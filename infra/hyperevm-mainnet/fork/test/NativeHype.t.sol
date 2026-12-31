// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

// Fork-only rehearsal. The manager and test accounts are impersonated only inside Forge.
interface Vm {
    function deal(address user, uint256 amount) external;
    function prank(address sender) external;
    function warp(uint256 time) external;
    function expectRevert() external;
}

struct Order {
    address buyToken;
    address receiver;
    uint256 sellAmount;
    uint256 buyAmount;
    bytes32 appData;
    uint256 feeAmount;
    uint32 validTo;
    bool partiallyFillable;
    int64 quoteId;
}

struct Trade {
    uint256 sell;
    uint256 buy;
    address receiver;
    uint256 sellAmount;
    uint256 buyAmount;
    uint32 validTo;
    bytes32 appData;
    uint256 feeAmount;
    uint256 flags;
    uint256 executed;
    bytes signature;
}

struct Interaction {
    address target;
    uint256 value;
    bytes data;
}

interface Flow {
    function createOrder(Order calldata order) external payable returns (bytes32);
    function wrap(uint256 amount) external;
    function invalidateOrder(Order calldata order) external;
    function invalidateOrdersIgnoringNotAllowed(Order[] calldata orders) external;
    function orders(bytes32 hash) external view returns (address, uint32);
}

interface Auth {
    function manager() external view returns (address);
    function isSolver(address solver) external view returns (bool);
    function addSolver(address solver) external;
    function removeSolver(address solver) external;
}

interface Token {
    function approve(address spender, uint256 amount) external returns (bool);
    function balanceOf(address who) external view returns (uint256);
    function allowance(address owner, address spender) external view returns (uint256);
    function withdraw(uint256 amount) external;
}

interface GP {
    function settle(
        address[] calldata tokens,
        uint256[] calldata prices,
        Trade[] calldata trades,
        Interaction[][3] calldata interactions
    ) external;
    function filledAmount(bytes calldata uid) external view returns (uint256);
    function setPreSignature(bytes calldata uid, bool status) external;
    function domainSeparator() external view returns (bytes32);
    function authenticator() external view returns (address);
    function vaultRelayer() external view returns (address);
}

contract NativeHypeTest {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    GP constant gp = GP(0x0864b65F1EFe752a699d119Ae0419E7331a8Bfce);
    Flow constant flow = Flow(0xd031Ce1C577caD1530BD8283CaA6a6a106A5b61B);
    Auth constant auth = Auth(0x9eFDcC2770Af6837B285702d386D558BD1066BA8);
    address constant safe = address(bytes20(hex"e049a64546fb8564cc4c7d64a0a1bae00aa801cf"));
    address constant whype = 0x5555555555555555555555555555555555555555;
    address constant usdt = 0xB8CE59FC3717ada4C02eaDF9682A9e934F625ebb;
    address constant native = 0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE;
    address constant router = 0x6D99e7f6747AF2cDbB5164b6DD50e40D4fDe1e77;
    address constant projectX = 0x1EbDFC75FfE3ba3de61E7138a3E8706aC841Af9B;
    address constant ultrasolid = 0xA09C58F1EDdDEB568A1ed034a6901Ff2564Cf6E6;
    address constant nest = 0xaA26B8e5Cadd04430c32787eCC3AA325e99681e9;
    address constant user = address(0xA0000101);
    address constant solver = address(0xA0000202);

    function setUp() external {
        require(block.chainid == 999 && block.number == 55046965, "pin chain and block");
        require(gp.authenticator() == address(auth) && auth.manager() == safe, "roles");
        require(!auth.isSolver(solver), "fixture already authorized");
        vm.deal(user, 12 ether);
    }

    function order(uint256 amount) internal view returns (Order memory) {
        return Order(usdt, user, amount, 69_000_000, keccak256("fork-only"), 0, uint32(block.timestamp + 300), false, 1);
    }

    function deposit(Order memory o) internal returns (bytes32 id) {
        vm.prank(user);
        id = flow.createOrder{value: o.sellAmount}(o);
        (address owner, uint32 expiry) = flow.orders(id);
        require(owner == user && expiry == o.validTo, "order not registered");
    }

    function testCancelWrappedAndRecover() external {
        Order memory o = order(1 ether);
        uint256 beforeBalance = user.balance;
        deposit(o);
        flow.wrap(o.sellAmount);
        vm.expectRevert();
        flow.invalidateOrder(o);
        vm.prank(user);
        flow.invalidateOrder(o);
        require(user.balance == beforeBalance, "refund mismatch");
        vm.expectRevert();
        vm.prank(user);
        flow.invalidateOrder(o);
    }

    function testExpiredBatchRefund() external {
        Order[] memory os = new Order[](1);
        os[0] = order(1 ether);
        uint256 beforeBalance = user.balance;
        deposit(os[0]);
        flow.invalidateOrdersIgnoringNotAllowed(os);
        require(user.balance == beforeBalance - 1 ether, "premature refund");
        vm.warp(uint256(os[0].validTo) + 1);
        flow.invalidateOrdersIgnoringNotAllowed(os);
        flow.invalidateOrdersIgnoringNotAllowed(os);
        require(user.balance == beforeBalance, "refund mismatch");
    }

    function testWrongValueAndAuthorization() external {
        Order memory o = order(1 ether);
        vm.expectRevert();
        vm.prank(user);
        flow.createOrder{value: 1 ether - 1}(o);
        vm.expectRevert();
        auth.addSolver(solver);
        vm.prank(safe);
        auth.addSolver(solver);
        require(auth.isSolver(solver));
        vm.prank(safe);
        auth.removeSolver(solver);
        require(!auth.isSolver(solver));
    }

    address constant usdc = address(bytes20(hex"b88339cb7199b77e23db6e890353e22632ba630f"));
    address constant kitten = 0x4e73E421480a7E0C24fB3c11019254edE194f736;
    address constant ramses = 0x76D91074B46fF76E04FE59a90526a40009943fd2;

    function authFork() internal {
        vm.prank(safe);
        auth.addSolver(solver);
    }

    function approveCall(address asset, address spender, uint256 amount) internal pure returns (Interaction memory) {
        return Interaction(asset, 0, abi.encodeCall(Token.approve, (spender, amount)));
    }

    function swapCall(address target, address from, address to, uint256 qty, uint256 min)
        internal
        view
        returns (Interaction memory)
    {
        if (target == projectX || target == ultrasolid) {
            return Interaction(
                target,
                0,
                abi.encodeWithSelector(
                    bytes4(0x414bf389), from, to, 500, address(gp), block.timestamp + 90, qty, min, 0
                )
            );
        }
        if (target == nest) {
            return Interaction(
                target,
                0,
                abi.encodeWithSelector(bytes4(0xbc651188), from, to, address(gp), block.timestamp + 90, qty, min, 0)
            );
        }
        require(target == router);
        return
            Interaction(router, 0, abi.encodeWithSelector(bytes4(0x04e45aaf), from, to, 500, address(gp), qty, min, 0));
    }

    function execute(
        address tokenIn,
        address tokenOut,
        Trade memory trade,
        uint256 output,
        Interaction[][3] memory calls
    ) internal {
        address[] memory tokens = new address[](2);
        tokens[0] = tokenIn;
        tokens[1] = tokenOut;
        uint256[] memory prices = new uint256[](2);
        prices[0] = output;
        prices[1] = trade.sellAmount;
        Trade[] memory trades = new Trade[](1);
        trades[0] = trade;
        vm.prank(solver);
        gp.settle(tokens, prices, trades, calls);
    }

    function sell(address target, bool viaUsdc) internal returns (bytes memory uid) {
        Order memory o = order(1 ether);
        bytes32 id = deposit(o);
        uid = abi.encodePacked(id, address(flow), type(uint32).max);
        Trade memory t = Trade(
            0,
            1,
            user,
            o.sellAmount,
            o.buyAmount,
            type(uint32).max,
            o.appData,
            0,
            64,
            0,
            abi.encodePacked(address(flow))
        );
        Interaction[][3] memory calls;
        calls[0] = new Interaction[](1);
        calls[0][0] = Interaction(address(flow), 0, abi.encodeCall(Flow.wrap, (o.sellAmount)));
        uint256 output = viaUsdc ? 70_256_559 : poolQuote(target, whype, usdt, o.sellAmount);
        uint256 held = Token(usdc).balanceOf(address(gp));
        if (viaUsdc) {
            uint256 mid = 70_218_135;
            calls[1] = new Interaction[](4);
            calls[1][0] = approveCall(whype, kitten, o.sellAmount);
            calls[1][1] = Interaction(
                kitten,
                0,
                abi.encodeWithSelector(
                    bytes4(0x1679c792),
                    whype,
                    usdc,
                    address(0),
                    address(gp),
                    block.timestamp + 120,
                    o.sellAmount,
                    mid,
                    0
                )
            );
            calls[1][2] = approveCall(usdc, ramses, mid);
            calls[1][3] = Interaction(
                ramses,
                0,
                abi.encodeWithSelector(
                    bytes4(0xa026383e), usdc, usdt, 1, address(gp), block.timestamp + 120, mid, output, 0
                )
            );
        } else {
            calls[1] = new Interaction[](2);
            calls[1][0] = approveCall(whype, target, o.sellAmount);
            calls[1][1] = swapCall(target, whype, usdt, o.sellAmount, output);
        }
        uint256 start = Token(usdt).balanceOf(user);
        uint256 buffer = Token(usdt).balanceOf(address(gp));
        execute(whype, usdt, t, output, calls);
        require(gp.filledAmount(uid) == o.sellAmount, "incorrect fill");
        require(Token(whype).allowance(address(gp), target) == 0, "residual WHYPE allowance");
        require(Token(usdt).balanceOf(user) == start + output, "short USDT0");
        require(Token(usdt).balanceOf(address(gp)) == buffer, "used USDT0 buffer");
        require(Token(usdc).balanceOf(address(gp)) == held, "intermediate balance changed");
        require(user.balance == 11 ether, "unexpected HYPE cost");
    }

    function testClearLegacyHyperSwapAllowance() external {
        Token wrapped = Token(whype);
        address settlement = address(gp);
        uint256 balance = wrapped.balanceOf(settlement);
        uint256 stable = Token(usdt).balanceOf(settlement);
        uint256 nativeBalance = settlement.balance;
        uint256 relayerAllowance = wrapped.allowance(address(flow), gp.vaultRelayer());
        require(wrapped.allowance(settlement, router) == type(uint256).max, "missing legacy approval");

        Interaction[][3] memory calls;
        calls[1] = new Interaction[](1);
        calls[1][0] = approveCall(whype, router, 0);
        vm.expectRevert();
        vm.prank(solver);
        gp.settle(new address[](0), new uint256[](0), new Trade[](0), calls);

        authFork();
        vm.prank(solver);
        gp.settle(new address[](0), new uint256[](0), new Trade[](0), calls);
        require(wrapped.allowance(settlement, router) == 0, "approval still active");
        require(settlement.balance == nativeBalance && wrapped.balanceOf(settlement) == balance, "HYPE moved");
        require(Token(usdt).balanceOf(settlement) == stable, "USDT0 moved");
        require(wrapped.allowance(address(flow), gp.vaultRelayer()) == relayerAllowance, "flow allowance changed");

        sell(router, false);
        require(wrapped.allowance(settlement, router) == 0, "unused swap allowance");
        require(wrapped.balanceOf(settlement) == balance, "used settlement buffer");
    }

    function testTwoLegNativeSale() external {
        authFork();
        sell(kitten, true);
    }

    function poolQuote(address target, address from, address to, uint256 amount) internal returns (uint256) {
        address quoter = target == projectX
            ? 0x239F11a7A3E08f2B8110D4CA9F6B95d4c8865258
            : 0x03A918028f22D9E1473B7959C927AD7425A45C7C;
        if (target == ultrasolid) quoter = 0xb1F334c91d9fDF2AEced703463B68Ff6947821A0;
        bytes memory request = abi.encodeWithSelector(bytes4(0xc6a5026a), from, to, amount, 500, 0);
        if (target == nest) {
            quoter = 0x3963FDf7dEf43Fc93FE9f5Dd8eA1Da27A88910E7;
            request = abi.encodeWithSelector(bytes4(0xe94764c4), from, to, address(0), amount, 0);
        }
        (bool ok, bytes memory data) = quoter.call(request);
        require(ok && data.length == (target == nest ? 192 : 128));
        if (target == nest) {
            (, uint256 consumed) = abi.decode(data, (uint256, uint256));
            require(consumed == amount, "partial input");
        }
        return abi.decode(data, (uint256));
    }

    // A direct deposit can bypass the orderbook's full-fill requirement.
    function partialRefund(bool expire, bool wrapAll) internal {
        authFork();
        Order memory o = order(1 ether);
        o.partiallyFillable = true;
        uint256 part = o.sellAmount / 2;
        uint256 cash = user.balance;
        uint256 stable = Token(usdt).balanceOf(user);
        uint256 nativeHeld = address(flow).balance;
        uint256 wrappedHeld = Token(whype).balanceOf(address(flow));
        uint256 stableBuffer = Token(usdt).balanceOf(address(gp));
        uint256 wrappedBuffer = Token(whype).balanceOf(address(gp));
        bytes memory uid = abi.encodePacked(deposit(o), address(flow), type(uint32).max);
        uint256 out = poolQuote(router, whype, usdt, part);
        require(out * 2 >= o.buyAmount, "price below limit");
        // EIP-1271 sell order with the partial-fill bit set.
        Trade memory t = Trade(
            0,
            1,
            user,
            o.sellAmount,
            o.buyAmount,
            type(uint32).max,
            o.appData,
            0,
            66,
            part,
            abi.encodePacked(address(flow))
        );
        Interaction[][3] memory calls;
        calls[0] = new Interaction[](1);
        calls[0][0] = Interaction(address(flow), 0, abi.encodeCall(Flow.wrap, (wrapAll ? o.sellAmount : part)));
        calls[1] = new Interaction[](2);
        calls[1][0] = approveCall(whype, router, part);
        calls[1][1] = swapCall(router, whype, usdt, part, out);
        execute(whype, usdt, t, out * 2, calls);
        require(gp.filledAmount(uid) == part && user.balance == cash - o.sellAmount, "partial fill");
        require(Token(usdt).balanceOf(user) == stable + out, "short USDT0");
        require(
            address(flow).balance + Token(whype).balanceOf(address(flow)) == nativeHeld + wrappedHeld + part,
            "remainder"
        );

        Order[] memory os = new Order[](1);
        os[0] = o;
        if (expire) {
            flow.invalidateOrdersIgnoringNotAllowed(os);
            require(user.balance == cash - o.sellAmount, "premature refund");
            vm.warp(uint256(o.validTo) + 1);
            flow.invalidateOrdersIgnoringNotAllowed(os);
        } else {
            vm.prank(user);
            flow.invalidateOrder(o);
        }
        require(user.balance == cash - part, "incorrect native refund");
        require(Token(usdt).balanceOf(user) == stable + out, "refund affected USDT0");
        require(
            address(flow).balance == nativeHeld && Token(whype).balanceOf(address(flow)) == wrappedHeld, "flow balance"
        );
        require(
            Token(usdt).balanceOf(address(gp)) == stableBuffer && Token(whype).balanceOf(address(gp)) == wrappedBuffer,
            "settlement balance"
        );
        flow.invalidateOrdersIgnoringNotAllowed(os);
        require(user.balance == cash - part, "repeat refund");
    }

    function testPartialCancel() external {
        partialRefund(false, false);
    }

    function testPartialBatchExpiry() external {
        partialRefund(true, false);
    }

    function testPartialCancelWrapped() external {
        partialRefund(false, true);
    }

    function testPartialBatchExpiryWrapped() external {
        partialRefund(true, true);
    }

    function testNativeSaleAndBuyBack() external {
        nativeRoundTrip(router, 70_217_289);
    }

    function testNativeSaleAndBuyBackProjectX() external {
        nativeRoundTrip(projectX, 70_233_315);
    }

    function testNativeSaleAndBuyBackUltrasolid() external {
        nativeRoundTrip(ultrasolid, 70_000_553);
    }

    function testNativeSaleAndBuyBackNest() external {
        nativeRoundTrip(nest, 70_217_508);
    }

    function nativeRoundTrip(address target, uint256 expected) internal {
        authFork();
        sell(target, false);
        uint256 amount = 70_000_000;
        uint256 output = poolQuote(target, usdt, whype, amount);
        require(output > 0.9 ether && output < 1.1 ether);
        uint32 expiry = uint32(block.timestamp + 300);
        bytes32 appData = keccak256("reverse");
        bytes32 orderHash = keccak256(
            abi.encode(
                bytes32(hex"d5a25ba2e97094ad7d83dc28a6572da797d6b3e7fc6663bd93efb789fc17e489"),
                usdt,
                native,
                user,
                amount,
                output,
                expiry,
                appData,
                0,
                keccak256("sell"),
                false,
                keccak256("erc20"),
                keccak256("erc20")
            )
        );
        bytes32 digest = keccak256(abi.encodePacked(hex"1901", gp.domainSeparator(), orderHash));
        bytes memory uid = abi.encodePacked(digest, user, expiry);
        address relayer = gp.vaultRelayer();
        vm.prank(user);
        gp.setPreSignature(uid, true);
        vm.prank(user);
        require(Token(usdt).approve(relayer, amount));
        Trade memory t = Trade(0, 1, user, amount, output, expiry, appData, 0, 96, 0, abi.encodePacked(user));
        Interaction[][3] memory calls;
        calls[1] = new Interaction[](3);
        calls[1][0] = approveCall(usdt, target, amount);
        calls[1][1] = swapCall(target, usdt, whype, amount, output);
        calls[1][2] = Interaction(whype, 0, abi.encodeCall(Token.withdraw, (output)));
        uint256 cash = user.balance;
        uint256 wrapped = Token(whype).balanceOf(user);
        uint256 held = Token(whype).balanceOf(address(gp));
        uint256 reserves = address(gp).balance;
        execute(usdt, native, t, output, calls);
        require(user.balance == cash + output && Token(whype).balanceOf(user) == wrapped, "not native HYPE");
        require(Token(usdt).balanceOf(user) == expected - amount, "incorrect stable balance");
        require(Token(whype).balanceOf(address(gp)) == held && address(gp).balance == reserves, "used buffer");
        require(gp.filledAmount(uid) == amount);
        require(Token(usdt).allowance(address(gp), target) == 0, "residual USDT0 allowance");
        require(Token(usdt).allowance(user, relayer) == 0, "residual relayer allowance");
    }

    // Exercise the same calldata grammars as the solver in both directions.
    function exercise(address target, bytes4 selector, uint256 tier, uint256 minOut) internal {
        vm.deal(address(this), 1 ether);
        (bool funded,) = whype.call{value: 1 ether}("");
        require(funded);
        for (uint256 i = 0; i < 2; ++i) {
            (address from, address to) = i == 0 ? (whype, usdt) : (usdt, whype);
            uint256 qty = i == 0 ? 1 ether : minOut;
            uint256 minimum = i == 0 ? minOut : 0.9 ether;
            uint256 start = Token(to).balanceOf(address(this));
            require(Token(from).approve(target, qty));
            bytes memory data;
            if (selector == 0x7dc20382) {
                data = abi.encodeWithSelector(selector, from, to, qty, minimum, address(this), address(0));
            } else if (selector == 0x04e45aaf) {
                data = abi.encodeWithSelector(selector, from, to, tier, address(this), qty, minimum, 0);
            } else {
                data = abi.encodeWithSelector(
                    selector, from, to, tier, address(this), block.timestamp + 120, qty, minimum, 0
                );
            }
            (bool ok,) = target.call(data);
            require(ok, "swap failed");
            uint256 received = Token(to).balanceOf(address(this)) - start;
            if (i == 0) require(received == minOut, "wrong forward amount");
            else require(received >= minimum, "short reverse amount");
            require(Token(from).allowance(address(this), target) == 0, "residual allowance");
        }
    }

    function testKitten() external {
        exercise(kitten, 0x1679c792, 0, 70_217_383);
    }

    function testHybraV3() external {
        exercise(0x7DB3D09fF3B398A771d0e2cdE8ac612941C9E801, 0x414bf389, 2500, 70_135_240);
    }

    function testHybraV4() external {
        exercise(0xbEc2Bf10B7172C8E5621569bD285E9adB1806426, 0xa026383e, 50, 70_160_379);
    }

    function testWoo() external {
        exercise(0x4c4AF8DBc524681930a27b2F1Af5bcC8062E6fB7, 0x7dc20382, 0, 70_187_688);
    }

    function testProjectX() external {
        exercise(projectX, 0x414bf389, 500, 70_233_315);
    }

    function testUltrasolid() external {
        exercise(ultrasolid, 0x414bf389, 500, 70_000_553);
    }

    function testRamses() external {
        exercise(ramses, 0xa026383e, 10, 70_206_549);
    }

    function testHyperSwap() external {
        exercise(router, 0x04e45aaf, 500, 70_217_289);
    }

    function testFuzzCancel(uint96 seed) external {
        uint256 amount = 1 + uint256(seed) % (10 ether);
        uint256 start = user.balance;
        Order memory o = order(amount);
        deposit(o);
        flow.wrap(amount);
        vm.prank(user);
        flow.invalidateOrder(o);
        require(user.balance == start && Token(whype).balanceOf(user) == 0);
    }
}
