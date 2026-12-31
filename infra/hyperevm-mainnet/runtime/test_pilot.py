"""Offline admission checks. No signer and no RPC."""
import hashlib
import runpy
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

pilot = runpy.run_path(Path(__file__).with_name("pilot.py"))
validate = pilot["validate"]
BOOK = dict(height=dict.fromkeys(pilot["INDEXES"], 100), trades=8, settlements=9,
            deposits=0, open_orders=0, expired=0)
SOLVER = dict(nonce=3, wei=106 * 10**15)
REFUND = dict(nonce=0, wei=10**16)


LIMITS = (dict(next=3, left=5 * 10**15, previous=0),
          dict(next=0, left=7_500_000_000_000_000, previous=0))


class Admission(unittest.TestCase):
    def test_relay_change_or_unavailable_credentials_prevent_renewal(self):
        import json
        import time
        from unittest.mock import Mock
        inspect = pilot["inspect_service"]
        generation = ["a" * 8 + "-1234-1234-1234-" + "0" * 12]
        check = Mock()
        services = dict(check=Mock(), check_credentials=check, sql=lambda *args: json.dumps(BOOK))
        tip = dict(number="0x64", timestamp=hex(int(time.time())), baseFeePerGas="0x1")
        with patch.dict(inspect.__globals__, runpy=Mock(), shutil=Mock(), monitor=Mock(),
                        rpc=lambda *args: tip, budgets=lambda: LIMITS,
                        metrics=lambda *args: json.dumps(dict(generation=generation[0])),
                        snapshot=lambda: (100, SOLVER, REFUND, dict(withinCaps=True, settlementTipWei=1))) as env:
            env["runpy"].run_path.return_value = services
            env["shutil"].disk_usage.return_value.free = 20 * 1024**3
            cached = inspect("test", "observe")
            self.assertEqual(inspect("test", "observe", cached), cached)
            check.assert_called_once()
            worker = Mock()
            result = worker.submit.return_value.result
            services["check"].side_effect = RuntimeError("unhealthy service")
            with self.assertRaisesRegex(RuntimeError, "unhealthy service"):
                inspect("test", "observe", worker=worker)
            worker.submit.assert_called_once_with(env["snapshot"])
            result.assert_not_called()
            services["check"].side_effect = None
            result.side_effect = [RuntimeError("snapshot unavailable"), cached[1], cached[1]]
            with self.assertRaisesRegex(RuntimeError, "snapshot unavailable"):
                inspect("test", "observe", worker=worker)
            self.assertEqual(inspect("test", "observe", worker=worker), cached)
            with patch.dict(env, relay_generation=Mock(side_effect=["before", "after"])):
                with self.assertRaisesRegex(RuntimeError, "changed chain"):
                    inspect("test", "observe", worker=worker)
            generation[0] = generation[0].replace("a", "b")
            with self.assertRaisesRegex(RuntimeError, "changed chain"):
                inspect("test", "observe", cached)
            # A reorg during the initial read must also invalidate the result.
            with patch.dict(env, relay_generation=Mock(side_effect=["before", "after"])):
                with self.assertRaisesRegex(RuntimeError, "changed chain"):
                    inspect("test", "observe")
            check.side_effect = RuntimeError("missing credential")
            with self.assertRaisesRegex(RuntimeError, "missing credential"):
                inspect("test", "observe")
            inspect("test", "after")
            generation[0] = None
            with self.assertRaisesRegex(RuntimeError, "missing relay generation"):
                inspect("test", "observe")

    def test_onchain_cancellations_clear_deposits_and_open_orders(self):
        for uid in (b"e.uid", b"o.uid"):
            self.assertIn(b"NOT EXISTS (SELECT 1 FROM onchain_order_invalidations i WHERE i.uid = " + uid + b")",
                          pilot["LEDGER"])

    def test_only_the_public_header_overlaps_chain_validation(self):
        from threading import Barrier
        snapshot = pilot["snapshot"]
        ready = Barrier(2, timeout=3)
        requests = []

        def wrong_chain(method, args):
            requests.append(method)
            ready.wait()
            return "0x1" if method == "eth_chainId" else {}

        with patch.dict(snapshot.__globals__, rpc=wrong_chain):
            with self.assertRaisesRegex(RuntimeError, "unexpected chain"):
                snapshot()
        self.assertCountEqual(requests, ["eth_chainId", "eth_getBlockByNumber"])

    def test_snapshot_pins_all_readers_and_checks_each_permission(self):
        snapshot = pilot["snapshot"]
        head = dict(number="0x64", hash="0x" + "12" * 32, baseFeePerGas=hex(100_000_000))
        pin = dict(blockHash=head["hash"], requireCanonical=True)
        addr = (pilot["SOLVER"], pilot["REFUNDER"], pilot["RETIRED"])
        multicall = "0xca11bde05977b3631167028862be2a173976ca11"
        def digest(data):
            return hashlib.sha256(bytes.fromhex(data[2:])).hexdigest()

        # Encoded independently with viem's aggregate((address,bytes)[]) ABI.
        values = [1, 0, 0, *[int(pilot[k], 16) for k in ("REGISTRY", "RELAYER", "SAFE")]]
        words = [100, 64, 6, 192, 256, 320, 384, 448, 512]
        for value in values:
            words.extend([32, value])
        def response():
            return "0x" + "".join(f"{n ^ 1 if wrong == i else n:064x}" for i, n in enumerate(words))
        wrong = None
        self.assertEqual(digest(response()), "cb1ea171ac4bb1fea171d120da8e45b12d298e1eb100911542b4b81b102b58fe")

        def fake(method, args):
            if method == "eth_chainId":
                return "0x3e7"
            if method == "eth_getBlockByNumber":
                self.assertEqual(args, ["latest", False])
                return head
            if method == "eth_feeHistory":
                self.assertEqual(args, ["0x3c", "0x64", [20]])
                return dict(reward=[["0x1"]] * 60, oldestBlock="0x29", baseFeePerGas=[head["baseFeePerGas"]] * 61)
            if method == "eth_call":
                self.assertEqual(args[1], pin)
                self.assertEqual(args[0]["to"], multicall)
                self.assertEqual(digest(args[0]["data"]), "bbbb35844337f0460230424b1448116dc363916870c7919f1981c63d1c20a39b")
                return response()
            if method == "eth_getCode" and args[0] == multicall:
                self.assertEqual(args[1], pin)
                return "0x00" if wrong == "code" else "0x01"
            self.assertIn(args[0], addr[:2])
            if method == "eth_getCode":
                self.assertEqual(args[1], pin)
                return "0x"
            if method == "eth_getBalance":
                self.assertEqual(args[1], "0x64")
                return hex(SOLVER["wei"] if args[0] == addr[0] else REFUND["wei"])
            self.assertEqual(method, "eth_getTransactionCount")
            self.assertIn(args[1], ["0x64", "pending"])
            return hex(int(args[0] == addr[0]) * 3 + int(wrong == args[1]))

        with patch.dict(snapshot.__globals__, {"rpc": fake, "MULTICALL_SHA256": digest("0x01")}):
            self.assertEqual(snapshot()[:3], (100, SOLVER, REFUND))
            for wrong in [*range(len(words)), "code", "pending"]:
                with self.subTest(wrong=wrong), self.assertRaises(RuntimeError):
                    snapshot()

    def test_only_a_confirmed_local_orderbook_can_hold_a_fresh_proof(self):
        publish = pilot["publish"]
        with tempfile.TemporaryDirectory() as work, patch.dict(publish.__globals__) as env:
            from unittest.mock import Mock
            http = env["HTTPConnection"] = Mock()
            proof = Path(work) / "admission"
            for status in (204, 503):
                http.return_value.getresponse.return_value.status = status
                if status == 204:
                    publish(proof, "a" * 40, 1000000000)
                    self.assertEqual(proof.read_text(), "a" * 40)
                    self.assertEqual(proof.stat().st_mtime_ns, 1000000000)
                    self.assertEqual(proof.stat().st_mode & 0o777, 0o600)
                    http.assert_called_once_with("127.0.0.1", 18099, timeout=2)
                    http.return_value.request.assert_called_once_with("POST", "/api/hyperevm/ready", body=b"")
                else:
                    with self.assertRaises(RuntimeError):
                        publish(proof, "b" * 40, 2000000000)
                    self.assertEqual(list(Path(work).iterdir()), [])

    def test_fee_guard_uses_the_verified_block_and_live_limits(self):
        head = dict(number="0x64", baseFeePerGas=hex(100_000_000))
        history = dict(reward=[["0x0"]] * 58 + [[hex(10_000_000)], [hex(30_000_000)]],
                       oldestBlock="0x29", baseFeePerGas=[head["baseFeePerGas"]] * 61)
        fees = pilot["fees"]
        price = fees(head, history)
        self.assertTrue(price["withinCaps"])
        self.assertEqual(price["settlementMinCapWei"], 133_500_000)
        self.assertEqual(price["settlementCapWei"], 2_212_389_380)
        self.assertEqual(price["cancellationCapWei"], 2_500_000_000)
        self.assertLessEqual(price["settlementCapWei"] * 113 // 100, price["cancellationCapWei"])
        self.assertEqual(price["refundCapWei"], 1_500_000_000)
        self.assertTrue(fees(head, history | {"reward": [[hex(1_500_000_000)]] * 60})["withinCaps"])
        # A first submission could fit under 2.5 gwei yet leave no room to cancel it.
        tight = fees(head, history | {"reward": [[hex(2_100_000_000)]] * 60})
        self.assertLess(tight["settlementMinCapWei"], tight["cancellationCapWei"])
        self.assertFalse(tight["withinCaps"])
        expensive = hex(1_400_000_000)
        high = fees(head | {"baseFeePerGas": expensive}, history | {"baseFeePerGas": [expensive] * 61})
        self.assertLess(high["settlementMinCapWei"], high["settlementCapWei"])
        self.assertGreater(high["refundMinCapWei"], high["refundCapWei"])
        self.assertFalse(high["withinCaps"])
        self.assertFalse(fees(head, history | {"reward": [[hex(5_000_000_000)]] * 60})["withinCaps"])
        with self.assertRaises(RuntimeError):
            fees(head, history | {"oldestBlock": "0x28"})

    def test_journal_replay_is_conservative(self):
        journal = pilot["journal"]
        header = b"ophis-999-v1 driver 3 100\n"
        def replay(data):
            return journal(header + data, "driver", 3, 100)
        self.assertEqual(replay(b""), dict(next=3, previous=0, left=200))
        self.assertEqual(replay(b"3 20\n3 40\n4 30\n"), dict(next=5, previous=30, left=130))
        self.assertEqual(replay(b"3 100\n4 100\n")["left"], 0)
        for data in (b"3 0\n", b"3 10", b"3 70\n3 50\n", b"3 100\n4 100\n5 1\n",
                     b"3 1\n4 2\n3 10\n", b"4 20\n", b"3 101\n", b"03 1\n", b"3 10\r\n", b"\n"):
            with self.assertRaises(RuntimeError):
                replay(data)
        with self.assertRaises(RuntimeError):
            journal(header, "refunder", 0, 100)

    def test_approval_and_wallet_reserves_are_separate(self):
        driver = SOLVER | {"wei": 105_000_000_000_000_000}
        refund = REFUND | {"wei": 7_500_000_000_000_000}
        validate(BOOK, 104, driver, refund, True, LIMITS)
        for which in (0, 1):
            values = [driver.copy(), refund.copy()]
            values[which]["wei"] -= 1
            with self.assertRaises(RuntimeError):
                validate(BOOK, 104, *values, True, LIMITS)
            updated = [limit.copy() for limit in LIMITS]
            updated[which]["left"] //= 2
            updated[which]["next"] += 1
            updated[which]["previous"] = updated[which]["left"]
            with self.assertRaises(RuntimeError):
                validate(BOOK, 104, driver, refund, True, updated)
            validate(BOOK, 104, driver, refund, False, updated)
            values[which]["nonce"] += 1
            validate(BOOK, 104, *values, True, updated)
            updated[which]["left"] -= 1
            with self.assertRaises(RuntimeError):
                validate(BOOK, 104, *values, True, updated)

    def test_denies_unsafe_opening(self):
        validate(BOOK, 104, SOLVER, REFUND, True, LIMITS)
        for ledger in (dict(deposits=1), dict(open_orders=1), dict(expired=1), dict(trades=7),
                       dict(settlements=8), dict(height={}), dict(height=BOOK["height"] | {"settlements": 90})):
            with self.assertRaises(RuntimeError):
                validate(BOOK | ledger, 104, SOLVER, REFUND, True, LIMITS)
        for d, r in (({"wei": 10**17}, {}), ({"nonce": 2}, {}), ({"nonce": 4}, {}),
                     ({}, {"nonce": 1}), ({}, {"wei": 0})):
            with self.assertRaises(RuntimeError):
                validate(BOOK, 104, SOLVER | d, REFUND | r, True, LIMITS)
        validate(BOOK | {"deposits": 1}, 104, SOLVER, REFUND, False, LIMITS)

    def test_terminal_monitor_requires_fresh_targets_and_clean_submissions(self):
        monitor = pilot["monitor"]
        labels = ["Expired", "Other", "Revert", "GasPriceCapExceeded", "Disabled"]
        readings = {
            19099: "driver_last_block_number 99\n" + "".join(
                f'driver_mempool_submission{{mempool="pool",result="{name}"}} 0\n' for name in labels),
            19599: "gp_v2_autopilot_last_block_number 100\n"
                   "gp_v2_autopilot_autopilot_maintenance_last_updated_block 98\n",
            9586: "gp_v2_api_last_block_number 101\n",
            19292: 'refunder_main_refunding_loops{result="success"} 2\n',
        }
        with patch.dict(monitor.__globals__, metrics=readings.__getitem__):
            monitor(100, True)
            for port in readings:
                with patch.dict(readings, {port: ""}), self.assertRaises(RuntimeError):
                    monitor(100, True)
            with self.assertRaises(RuntimeError):
                monitor(109, True)
            readings[19099] = readings[19099].replace('result="Revert"} 0', 'result="Revert"} 1')
            with self.assertRaises(RuntimeError):
                monitor(100, True)
            del readings[19292]
            monitor(100, False)

    def test_monitor_withdraws_permission_on_failure_and_drains_before_exit(self):
        from unittest.mock import Mock
        supervise = pilot["supervise"]
        with tempfile.TemporaryDirectory() as work, patch.dict(supervise.__globals__) as env:
            proof = Path(work) / "admission"
            revision = "f" * 40
            env["sys"] = Mock()
            env["sys"].stdin.readline.return_value = "STOP\n"
            env["select"] = Mock()
            env["time"] = Mock()
            env["time"].monotonic.side_effect = [0, 1, 21, 28, 29, 30, 31, 44]
            env["publish"] = lambda path, rev, checked_ns: path.write_text(rev)
            env["inspect_service"] = Mock(side_effect=[("cache",), RuntimeError("stale index"),
                                                      ("renewed",), None, None])
            order = iter([(True, False), (False, False), (True, True), (False, False)])
            def ready(*args):
                opened, stop = next(order)
                self.assertEqual(proof.exists(), opened)
                return ([1] if stop else [], [], [])
            env["select"].select.side_effect = ready
            supervise(revision, proof)
            self.assertFalse(proof.exists())
            self.assertEqual([x.args[1] for x in env["inspect_service"].call_args_list],
                             ["serve", "serve", "serve", "after", "after"])
            self.assertEqual([x.kwargs.get("worker") is not None for x in env["inspect_service"].call_args_list],
                             [False, True, False, False, False])
            env["sys"].stdin.isatty.return_value = False
            with self.assertRaises(RuntimeError):
                supervise(revision, proof)


if __name__ == "__main__":
    unittest.main()
