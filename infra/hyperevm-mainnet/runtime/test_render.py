import contextlib
import json
import os
import runpy
import tempfile
import tomllib
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parents[1]


class HyperEvmConfig(unittest.TestCase):
    def test_solver_log_level(self):
        run = runpy.run_path(HERE / "runtime/read_service.py")
        render = runpy.run_path(HERE / "fork/render.py")["render"]
        with tempfile.TemporaryDirectory() as tmp, contextlib.chdir(tmp), patch("os.execve") as execute:
            Path("config").mkdir()
            render(Path("config"), 55046965, run["SOLVER"])
            run["start"]("first")
            env = execute.call_args.args[2]
            self.assertEqual(env["LOG"], "warn")
            self.assertNotIn("OPHIS_INTER_SERVICE_AUTH_TOKEN", env)
            self.assertNotIn("PGPASSWORD", env)

    def test_credentials_only_reach_their_services(self):
        run = runpy.run_path(HERE / "runtime/read_service.py")
        render = runpy.run_path(HERE / "fork/render.py")["render"]
        private = {"db": os.urandom(18).hex(), "auth": os.urandom(32).hex()}
        with tempfile.TemporaryDirectory() as tmp, contextlib.chdir(tmp), patch("os.execve") as execute:
            Path("config").mkdir()
            Path("logs").mkdir()
            Path("logs/rpc.log").write_text('{"archiveThrough":55046965}\n')
            render(Path("config"), 55046965, run["SOLVER"])
            config = Path("config/orderbook.toml")
            url = tomllib.loads(config.read_text())["database"]["write-url"]
            self.assertEqual(url, "postgresql://hype@127.0.0.1:15999/hype")
            start = run["start"]
            with patch.dict(start.__globals__, credential=private.__getitem__):
                for role in run["COMMANDS"]:
                    start(role)
                    _, argv, env = execute.call_args.args
                    for value in private.values():
                        self.assertNotIn(value, repr(argv))
                    self.assertEqual(env.get("PGPASSWORD"),
                                     private["db"] if role in ("autopilot", "orderbook") else None)
                    self.assertEqual(env.get("OPHIS_INTER_SERVICE_AUTH_TOKEN"),
                                     None if role in ("first", "second") else private["auth"])
                config.write_text(config.read_text().replace("hype@", "hype:legacy@"))
                with self.assertRaises(ValueError):
                    start("orderbook")
                self.assertEqual(execute.call_count, len(run["COMMANDS"]))

    def test_rejects_invalid_service_credentials(self):
        credential = runpy.run_path(HERE / "runtime/database.py")["credential"]
        with patch.dict(credential.__globals__, store_id=lambda: "fixture", docker=lambda *args: b"bad"):
            for name in ("db", "auth", "../db", ""):
                with self.assertRaises(ValueError):
                    credential(name)

    def test_failed_credential_write_cleans_only_its_own_container(self):
        start = runpy.run_path(HERE / "runtime/database.py")["start_credentials"]
        cid = "a" * 64
        removed = []
        values = {}

        def docker(*args, body=b""):
            if args[0] == "context":
                return b"colima"
            if args[0] == "run":
                if collision:
                    raise RuntimeError("already running")
                return cid.encode()
            if args[0] == "rm":
                removed.append(args[-1])
                return cid.encode()
            self.assertEqual(args[:3], ("exec", "-i", cid))
            if args[-1].endswith("/auth"):
                raise RuntimeError("write failed")
            values["db"] = body.decode()
            return b""

        with patch.dict(start.__globals__, docker=docker, store_id=lambda: cid, credential=values.get):
            collision = True
            with self.assertRaisesRegex(RuntimeError, "already running"):
                start()
            self.assertEqual(removed, [])
            collision = False
            with self.assertRaisesRegex(RuntimeError, "write failed"):
                start()
            self.assertEqual(removed, [cid])

    def test_operated_chain_policies(self):
        render = runpy.run_path(HERE / "fork/render.py")["render"]
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            render(root, 55046965, "0x" + "11" * 20)
            auto = tomllib.loads((root / "autopilot.toml").read_text())
            book = tomllib.loads((root / "orderbook.toml").read_text())
            driver = tomllib.loads((root / "driver.toml").read_text())
        # Every selectable asset needs an explicit balance slot in both verifiers.
        token_list = HERE.parents[1] / "apps/frontend/apps/cowswap-frontend/public/token-lists/ophis.json"
        assets = {t["address"].lower() for t in json.loads(token_list.read_text())["tokens"] if t["chainId"] == 999}
        self.assertEqual(len(assets), 23)
        assets.add("0x" + "55" * 20)
        for config in (book, auto):
            estimator = config["price-estimation"]
            self.assertEqual(estimator["quote-verification"], "enforce")
            slots = estimator["balance-overrides"]["token-overrides"]
            self.assertEqual({key.lower() for key in slots}, assets)
            for key, slot in slots.items():
                self.assertEqual(slot["target_contract"], key)
                self.assertEqual(slot["type"], "SolidityMapping")
        self.assertEqual(driver["submission"]["gas-price-cap"], "2500000000")
        # If the moving gas price loses quorum, use the driver's verified history.
        self.assertEqual(driver["gas-estimator"], {"estimator": "alloy", "past-blocks": 60, "reward-percentile": 20.0})
        for service in (book["shared"], auto):
            self.assertEqual(service["gas-estimators"], [
                {"type": "Web3"},
                {"type": "Driver", "url": "http://127.0.0.1:19099/gasprice"},
            ])
        self.assertEqual(driver["tx-gas-limit"], "1000000")
        self.assertEqual(book["native-price-estimation"]["cache"]["max-age"], "30s")
        self.assertEqual(auto["native-price-estimation"]["cache"]["max-age"], "90s")
        self.assertEqual(book["shared"]["logging"]["filter"], "warn,orderbook::api::post_quote=error")
        self.assertEqual(auto["logging"]["filter"], "warn")
        for chain in ("optimism", "unichain", "robinhood"):
            filename = "autopilot.toml" if chain == "optimism" else "autopilot.toml.tmpl"
            baseline = HERE.parent / f"{chain}-mainnet/configs" / filename
            policy = tomllib.loads(baseline.read_text())["fee-policies"]
            self.assertEqual(auto["fee-policies"], policy, chain)
        for config in (auto, book):
            registry = config["partner-fee-registry"]
            self.assertTrue(registry["registry-enabled"])
            self.assertFalse(registry["registration-enabled"])
        self.assertEqual(auto["partner-fee-registry"], book["partner-fee-registry"])
