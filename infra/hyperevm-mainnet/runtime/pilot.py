"""Attended HyperEVM admission. Only a healthy foreground session refreshes readiness."""
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPConnection, HTTPException
import hashlib
import json
import os
from pathlib import Path
import re
import runpy
import select
import stat
import shutil
import subprocess
import sys
import tempfile
import time

SOLVER = "0x904a90cdf5088f912dfe17333213c50cd7f0a803"
REFUNDER = "0x5ff730acba9cce2b077ca9eda55136d35e6493ef"
RETIRED = "0xfb308397267878228f7761311dbd6bc6fca1bb5a"
REGISTRY = "0x9efdcc2770af6837b285702d386d558bd1066ba8"
SETTLEMENT = "0x0864b65f1efe752a699d119ae0419e7331a8bfce"
RELAYER = "0x842f655c9310c32e5932a0ebfa80c4cd358c0205"
SAFE = "0xe049a64546fb8564cc4c7d64a0a1bae00aa801cf"
MULTICALL = "0xca11bde05977b3631167028862be2a173976ca11"
# SHA-256 of the canonical Multicall3 runtime, checked again at the same block.
MULTICALL_SHA256 = "2756d7c52baee85cacb504f6ee1df7aad6809ac8d94a4a111d76991f90d36d6e"
DRIVER_CAP = 2_500_000_000
SUBMIT_CAP = DRIVER_CAP * 100 // 113  # Leave the driver's 13% replacement bump available.
REFUND_CAP = 1_500_000_000
INDEXES = {"settlements", "onchain_orders", "ethflow_refunds"}
# EthFlow's settlement order uses uint32 MAX. The deposit has its own real deadline.
LEDGER = b"""
BEGIN READ ONLY;
SET LOCAL statement_timeout = '4s';
WITH pending AS (
  SELECT o.uid, e.valid_to AS deadline FROM ethflow_orders e
  JOIN orders o ON o.uid = e.uid
  JOIN onchain_placed_orders p ON p.uid = o.uid AND NOT p.is_reorged
  WHERE NOT EXISTS (SELECT 1 FROM ethflow_refunds r WHERE r.order_uid = e.uid)
    AND NOT EXISTS (SELECT 1 FROM invalidations i WHERE i.order_uid = e.uid)
    AND NOT EXISTS (SELECT 1 FROM onchain_order_invalidations i WHERE i.uid = e.uid)
    AND NOT EXISTS (SELECT 1 FROM trades t WHERE t.order_uid = e.uid
                     AND NOT o.partially_fillable AND o.kind = 'sell'
                     AND t.sell_amount = o.sell_amount)
)
SELECT json_build_object(
 'height', (SELECT json_object_agg(contract,block_number) FROM last_indexed_blocks),
 'trades', (SELECT count(*) FROM trades),
 'settlements', (SELECT count(*) FROM settlements),
 'deposits', (SELECT count(*) FROM pending),
 'expired', (SELECT count(*) FROM pending WHERE deadline < EXTRACT(EPOCH FROM NOW())),
 'open_orders', (SELECT count(*) FROM orders o WHERE o.true_valid_to >= EXTRACT(EPOCH FROM NOW())
                   AND o.cancellation_timestamp IS NULL AND NOT EXISTS
                   (SELECT 1 FROM trades t WHERE t.order_uid=o.uid AND NOT o.partially_fillable)
                   AND NOT EXISTS (SELECT 1 FROM invalidations i WHERE i.order_uid=o.uid)
                   AND NOT EXISTS (SELECT 1 FROM onchain_order_invalidations i WHERE i.uid = o.uid))
);
COMMIT;
"""


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def rpc(method, args):
    http = HTTPConnection("127.0.0.1", 18599, timeout=9)
    try:
        body = json.dumps(dict(id=1, jsonrpc="2.0", method=method, params=args))
        http.request("POST", "/", body, {"Content-Type": "application/json"})
        res = http.getresponse()
        row = json.loads(res.read(512_000))
        require(res.status == 200 and row.get("id") == 1 and "error" not in row,
                f"verified {method} unavailable")
        return row["result"]
    finally:
        http.close()


def permissions(pin, height):
    # aggregate((address,bytes)[]) returns the block number and six single-word results.
    def words(*values):
        return "".join(f"{n:064x}" for n in values)

    checks = [(REGISTRY, "02cc250d" + words(int(a, 16)), int(a == SOLVER)) for a in (SOLVER, REFUNDER, RETIRED)]
    checks.extend([(SETTLEMENT, "2335c76b", int(REGISTRY, 16)), (SETTLEMENT, "9b552cc2", int(RELAYER, 16)),
                   (REGISTRY, "481c6a75", int(SAFE, 16))])
    n = len(checks)
    offsets, payload, expected = [], "", ""
    for target, data, value in checks:
        offsets.append(n * 32 + len(payload) // 2)
        payload += words(int(target, 16), 64, len(data) // 2) + data.ljust((len(data) + 63) // 64 * 64, "0")
        expected += words(32, value)
    request = "0x252dba42" + words(32, n, *offsets) + payload
    reply = "0x" + words(height, 64, n, *(n * 32 + i * 64 for i in range(n))) + expected
    result = rpc("eth_call", [dict(to=MULTICALL, data=request), pin])
    require(result == reply, "solver authorization, contract or block changed")


def funds(address, number):
    amount = int(rpc("eth_getBalance", [address, number]), 16)
    nonce = int(rpc("eth_getTransactionCount", [address, number]), 16)
    pending = int(rpc("eth_getTransactionCount", [address, "pending"]), 16)
    require(nonce == pending, "unconfirmed transaction or changed nonce")
    return dict(wei=amount, nonce=nonce)


def fees(head, history):
    base = int(head["baseFeePerGas"], 16)
    rewards = history["reward"]
    require(len(rewards) == 60 and base > 0 and
            int(history["oldestBlock"], 16) + 59 == int(head["number"], 16) and
            int(history["baseFeePerGas"][-2], 16) == base, "fee snapshot mismatch")
    # Match the configured Alloy estimator and the driver's five percent tip.
    tips = sorted(int(row[0], 16) for row in rewards if int(row[0], 16)) or [1]
    tip = (tips[(len(tips)-1)//2] + tips[len(tips)//2]) // 2
    tip += min(3_000_000_000, tip // 20)
    margin = base + (base + 7) // 8
    return dict(baseWei=base, settlementTipWei=tip, settlementMinCapWei=margin + tip,
                refundMinCapWei=margin + 1_000_000,
                settlementCapWei=SUBMIT_CAP, cancellationCapWei=DRIVER_CAP, refundCapWei=REFUND_CAP,
                withinCaps=margin + tip <= SUBMIT_CAP and margin + 1_000_000 <= REFUND_CAP)


DRIVER_TX = 1_000_000 * DRIVER_CAP
REFUND_TX = 2_500_000 * REFUND_CAP
ROOT = Path("/Library/OphisHyperEVM-999")


def journal(rows, role, first, cap):
    header = f"ophis-999-v1 {role} {first} {cap}\n".encode()
    require(rows.startswith(header) and rows.endswith(b"\n") and b"\r" not in rows, "invalid gas journal")
    next_nonce, previous, left = first, 0, cap * 2
    for row in rows[len(header):].splitlines():
        require(re.fullmatch(rb"(0|[1-9][0-9]{0,19}) [1-9][0-9]{0,15}", row), "invalid fee record")
        nonce, amount = map(int, row.split())
        if nonce == next_nonce:
            next_nonce += 1
            previous = 0
        else:
            require(first <= nonce == next_nonce - 1, "invalid gas nonce")
        require(previous < amount <= cap, "invalid gas ceiling")
        left -= amount - previous
        require(left >= 0, "unauthorized gas total")
        previous = amount
    return dict(next=next_nonce, left=left, previous=previous)


def remaining(role, first, cap):
    path = ROOT / f"fees-v1-{role}"
    meta = path.lstat()
    require(stat.S_ISREG(meta.st_mode) and meta.st_uid == 0 and meta.st_nlink == 1
            and stat.S_IMODE(meta.st_mode) == 0o444 and meta.st_flags & stat.UF_APPEND
            and meta.st_size <= 1_048_576, "unprotected gas journal")
    return journal(path.read_bytes(), role, first, cap)


def budgets():
    return (remaining("driver", 3, DRIVER_TX), remaining("refunder", 0, REFUND_TX))


def validate(book, tip, solver, refund, opening, limits):
    require(set(book["height"]) == INDEXES, "missing or unknown cursor")
    require(all(-3 <= tip - n <= 10 for n in book["height"].values()), "stale index")
    require(book["settlements"] >= 9 and book["trades"] >= 8, "missing trial history")
    for account, limit, cap, floor in zip((solver, refund), limits, (DRIVER_TX, REFUND_TX), (10**17, 0), strict=True):
        gap = limit["next"] - account["nonce"]
        require(gap in (0, 1) and (not gap or limit["previous"]), "signing history does not match chain")
        if opening:
            require(not gap, "unconfirmed gas reservation")
            require(limit["left"] >= cap, "insufficient gas authorization for another full call")
            require(account["wei"] >= floor + limit["left"], "insufficient protected balance")
    if opening:
        require(not book["deposits"] and not book["open_orders"] and not book["expired"],
                "waiting for outstanding orders or refunds")


def publish(proof, revision, checked_ns):
    with tempfile.NamedTemporaryFile(dir=proof.parent, delete=False) as f:
        f.write(revision.encode("ascii"))
    try:
        # A check begun before an order committed cannot authorize its successor.
        os.utime(f.name, ns=(checked_ns, checked_ns))
        os.replace(f.name, proof)
        client = HTTPConnection("127.0.0.1", 18099, timeout=2)
        try:
            client.request("POST", "/api/hyperevm/ready", body=b"")
            require(client.getresponse().status == 204, "orderbook admission closed")
        finally:
            client.close()
    except BaseException:
        proof.unlink(missing_ok=True)
        raise
    finally:
        Path(f.name).unlink(missing_ok=True)


def metrics(port, path="/metrics"):
    http = HTTPConnection("127.0.0.1", port, timeout=2)
    try:
        http.request("GET", path)
        res = http.getresponse()
        raw = res.read(1_048_577)
        require(res.status == 200 and len(raw) <= 1_048_576, f"invalid metrics on {port}")
        return raw.decode("utf-8")
    finally:
        http.close()


def relay_generation():
    value = json.loads(metrics(18599, "/metrics.json")).get("generation")
    require(isinstance(value, str) and re.fullmatch(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}", value),
            "missing relay generation")
    return value


def monitor(height, signed):
    def gauge(text, name):
        match = re.search("^" + re.escape(name) + r" ([0-9]+)$", text, re.MULTILINE)
        require(match, "required HyperEVM metric missing")
        return int(match[1])

    driver = metrics(19099)
    pilot = metrics(19599)
    for value in (gauge(driver, "driver_last_block_number"),
                  gauge(pilot, "gp_v2_autopilot_last_block_number"),
                  gauge(pilot, "gp_v2_autopilot_autopilot_maintenance_last_updated_block"),
                  gauge(metrics(9586), "gp_v2_api_last_block_number")):
        require(-3 <= height - value <= 10, "service block observations are stale")
    if signed:
        require(gauge(metrics(19292), 'refunder_main_refunding_loops{result="success"}') > 0,
                "no successful refund check")
        # A new driver starts with zero failures. Reconcile a failed submission
        # and restart the attended session before taking more orders.
        counts = re.findall(r'^driver_mempool_submission\{[^}\n]*result="(Revert|Expired|GasPriceCapExceeded|Other|Disabled)"[^}\n]*\} ([0-9]+)$',
                            driver, re.MULTILINE)
        require(len({name for name, _ in counts}) == 5 and not any(int(n) for _, n in counts),
                "check solver submission counters before restarting")


def snapshot():
    with ThreadPoolExecutor(5) as pool:
        # Only the public header is independent of the chain check.
        chain = pool.submit(rpc, "eth_chainId", [])
        head = rpc("eth_getBlockByNumber", ["latest", False])
        require(chain.result() == "0x3e7", "unexpected chain")
        pin = dict(blockHash=head["hash"], requireCanonical=True)
        history = pool.submit(rpc, "eth_feeHistory", ["0x3c", head["number"], [20]])
        auth = pool.submit(permissions, pin, int(head["number"], 16))
        code = pool.submit(rpc, "eth_getCode", [MULTICALL, pin])
        accounts = pool.map(lambda a: funds(a, head["number"]), (SOLVER, REFUNDER))
        codes = pool.map(lambda a: rpc("eth_getCode", [a, pin]), (SOLVER, REFUNDER))
        price = fees(head, history.result())
        auth.result()
        runtime = code.result()
        require(isinstance(runtime, str) and runtime.startswith("0x") and
                hashlib.sha256(bytes.fromhex(runtime[2:])).hexdigest() == MULTICALL_SHA256,
                "unexpected Multicall3 runtime")
        solver, refund = accounts
        require(list(codes) == ["0x", "0x"], "unexpected signer code")
    return int(head["number"], 16), solver, refund, price


def inspect_service(revision, mode, cached=None, *, worker=None):
    require(shutil.disk_usage(".").free >= 16 * 1024**3, "less than 16 GiB free")
    runtime = Path(__file__).parent
    signed = mode in ("active", "serve", "refunding")
    if signed:
        for uid, name in [(504, "refunder"), (503, "driver")]:
            if name == "driver" and mode == "refunding":
                continue
            matches = subprocess.run(["/usr/bin/pgrep", "-x", "-u", str(uid), name],
                                     capture_output=True, timeout=2)
            require(matches.returncode == 0 and len(matches.stdout.splitlines()) == 1,
                    f"one protected {name} process required")
    initial = cached is None
    if initial:
        generation = relay_generation()
        # Overlap only a healthy session's refresh. A failed service probe must close
        # admission immediately, even while the read-only snapshot is in flight.
        pending = worker.submit(snapshot) if worker else None
    runpy.run_path(runtime / "health.py")["check"](revision, signed=signed)
    if initial:
        cached = generation, pending.result() if pending else snapshot()
    generation, readings = cached
    head, solver, refund, price = readings
    database = runpy.run_path(runtime / "database.py")
    if initial and mode != "after":
        database["check_credentials"]()
    book = json.loads(database["sql"](LEDGER, "hype", "hype"))
    tip = rpc("eth_getBlockByNumber", ["latest", False])
    age = int(time.time()) - int(tip["timestamp"], 16)
    require(-1 <= age <= 5, "stale RPC")
    height = int(tip["number"], 16)
    require(0 <= height - head <= (10 if initial else 30), "stale balance snapshot")
    limits = budgets()
    opening = mode in ("before", "serve", "observe")
    validate(book, height, solver, refund, opening, limits)
    base = int(tip["baseFeePerGas"], 16)
    margin = base + (base + 7) // 8
    if opening:
        monitor(height, signed)
        require(price["withinCaps"] and 0 < margin <= REFUND_CAP - 1_000_000
                and margin + price["settlementTipWei"] <= SUBMIT_CAP,
                "current fees exceed protected limits")
    if mode == "recover":
        limit = limits[1]
        available = limit["left"] + (limit["previous"] if refund["nonce"] < limit["next"] else 0)
        require(book["expired"] and available > 0, "no expired deposit or refund budget")
        require(price["refundMinCapWei"] <= REFUND_CAP and refund["wei"] >= available,
                "refund price or balance outside limits")
    if mode == "after":
        require(not book["deposits"] and not book["open_orders"] and not book["expired"],
                "pending deposits or open orders")
        require(all(a["nonce"] == b["next"] for a, b in zip((solver, refund), limits)),
                "unconfirmed gas reservation")
    require(generation == relay_generation(), "relay restarted or detected a changed chain")
    if initial:
        print(json.dumps(dict(mode=mode, block=height, age=age, solver=solver, refund=refund,
                              gas=price, budgets=limits, **book)), flush=True)
    return cached


def supervise(revision, proof):
    require(sys.stdin.isatty(), "attended terminal required")
    cache, state, drain = None, None, None
    checked = 0.0
    worker = ThreadPoolExecutor(1)
    print("Type STOP to close admission and reconcile outstanding transactions.", flush=True)
    try:
        while True:
            try:
                now = time.monotonic()
                if drain is not None:
                    proof.unlink(missing_ok=True)
                    inspect_service(revision, "after")
                    if now - drain >= 12:
                        return
                    status = "Closing. Waiting for the final index check."
                else:
                    refresh = cache is not None and now - checked >= 20
                    if cache is None or refresh:
                        cache, checked = None, now
                    checked_ns = time.time_ns()
                    cache = inspect_service(revision, "serve", cache, worker=worker if refresh else None)
                    require(time.monotonic() - now < 6, "slow readiness checks")
                    publish(proof, revision, checked_ns)
                    status = "Open. Keep Terminal connected."
            except (OSError, RuntimeError, ValueError, KeyError, HTTPException, subprocess.SubprocessError) as e:
                proof.unlink(missing_ok=True)
                reason = str(e) if isinstance(e, RuntimeError) else "required check unavailable"
                status = f"Closed. {reason}. Monitoring continues."
                cache = None
            if state != status:
                print(("\a" if status.startswith("Closed.") else "") + status, flush=True)
                state = status
            if select.select([sys.stdin], [], [], 2 if cache else 6)[0]:
                line = sys.stdin.readline()
                require(line, "terminal disconnected")
                if line.strip() == "STOP" and drain is None:
                    proof.unlink(missing_ok=True)
                    drain = time.monotonic()
    finally:
        proof.unlink(missing_ok=True)
        worker.shutdown(cancel_futures=True)


def main(revision, mode):
    require(re.fullmatch("[0-9a-f]{40}", revision)
            and mode in ("before", "active", "serve", "recover", "refunding", "after", "observe"),
            "unknown release or session phase")
    proof = Path("logs/admission")
    if mode == "serve":
        proof.unlink(missing_ok=True)
        supervise(revision, proof)
    else:
        inspect_service(revision, mode)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Pass full backend revision and session phase")
    try:
        main(*sys.argv[1:])
    except RuntimeError as error:
        raise SystemExit(f"Admission closed. {error}") from None
    except (OSError, ValueError, KeyError, HTTPException, subprocess.SubprocessError):
        raise SystemExit("Admission closed. A required service did not respond correctly.") from None
