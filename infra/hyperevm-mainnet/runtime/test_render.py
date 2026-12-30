import contextlib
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
            render(Path("config"), "fixture", 55046965, run["SOLVER"])
            run["start"]("first")
            env = execute.call_args.args[2]
            self.assertEqual(env["LOG"], "warn")
            self.assertNotIn("OPHIS_INTER_SERVICE_AUTH_TOKEN", env)

    def test_operated_chain_policies(self):
        render = runpy.run_path(HERE / "fork/render.py")["render"]
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            render(root, "fixture", 55046965, "0x" + "11" * 20)
            auto = tomllib.loads((root / "autopilot.toml").read_text())
            book = tomllib.loads((root / "orderbook.toml").read_text())
            driver = tomllib.loads((root / "driver.toml").read_text())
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
