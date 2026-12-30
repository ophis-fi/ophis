"""Start one private read service in the prepared directory, without a signing key."""
import json
import os
from pathlib import Path
import re
import resource
import runpy
import sys
import tomllib

SOLVER = "0x904a90cdF5088f912DFe17333213c50CD7F0a803"
DEPLOYMENT = 35173672
RPC = "http://127.0.0.1:18599"
CONFIG = Path("config")
COMMANDS = {
    "first": ["bin/solvers", "--addr", "127.0.0.1:18891", "hyperevm"],
    "second": ["bin/solvers", "--addr", "127.0.0.1:18892", "hyperevm"],
    "driver": ["bin/driver", "--addr", "127.0.0.1:19099", "--ethrpc", RPC,
               "--block-stream-poll-interval", "2s", "--ethrpc-max-concurrent-requests", "2"],
    "orderbook": ["bin/orderbook"],
    "autopilot": ["bin/autopilot"],
}


def secret(name, length):
    p = CONFIG / name
    data = p.read_text()
    if (p.is_symlink() or p.stat().st_uid != os.getuid() or p.stat().st_mode & 0o077
            or len(data) != length or not re.fullmatch("[a-f0-9]+", data)):
        raise ValueError("invalid private configuration")
    return data


def prepare():
    render = runpy.run_path("source/render.py")["render"]
    if any((CONFIG / (x + ".toml")).exists() for x in COMMANDS):
        raise ValueError("existing service configuration")
    render(CONFIG, secret("db", 36), DEPLOYMENT, SOLVER)


def start(role):
    args = COMMANDS[role]
    path = CONFIG / (role + ".toml")
    cfg = tomllib.loads(path.read_text())
    env = {"PATH": "/usr/bin:/bin", "LOG": "warn",
           "TOKIO_WORKER_THREADS": "1", "RAYON_NUM_THREADS": "1"}
    if role in ("autopilot", "orderbook", "driver"):
        env["OPHIS_INTER_SERVICE_AUTH_TOKEN"] = secret("auth", 64)
    if role == "orderbook":
        env["OPHIS_HYPEREVM_ADMISSION_FILE"] = str(Path.cwd() / "logs" / "admission")
    if role == "driver":
        if ([s["account"] for s in cfg["solver"]] != [SOLVER, SOLVER]
                or cfg["submission"]["mempool"] != [{"url": RPC}]):
            raise ValueError("read-only driver required")
    elif cfg.get("shared", cfg)["node-url"] != RPC:
        raise ValueError("unexpected RPC")
    if role == "autopilot":
        height = json.loads(Path("logs/rpc.log").read_text().splitlines()[0])["archiveThrough"]
        if not isinstance(height, int) or height < DEPLOYMENT:
            raise ValueError("archive not ready")
        env["OPHIS_HYPEREVM_ARCHIVE_THROUGH"] = str(height)
    os.execve(args[0], args + ["--config", str(path.resolve())], env)


if __name__ == "__main__":
    os.umask(0o077)
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    if CONFIG.is_symlink() or CONFIG.stat().st_mode & 0o077 or CONFIG.stat().st_uid != os.getuid():
        raise ValueError("private configuration directory required")
    if sys.argv[1:] == ["prepare"]:
        prepare()
    else:
        start(sys.argv[1])
