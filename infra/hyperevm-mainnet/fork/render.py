"""Shared HyperEVM settings. The command-line entry point only accepts a disposable fork."""

import json
import os
import sys
from http.client import HTTPConnection
from pathlib import Path


def render(out, password, block, solver):
    rpc = "http://127.0.0.1:18599"
    w = "0x5555555555555555555555555555555555555555"
    usd = "0xB8CE59FC3717ada4C02eaDF9682A9e934F625ebb"
    settle = "0x0864b65F1EFe752a699d119Ae0419E7331a8Bfce"
    flow = "0xd031Ce1C577caD1530BD8283CaA6a6a106A5b61B"
    helpers = '''balances = "0x764fe4aa1ff493cf39931c7923c8ff5837596504"
signatures = "0xe4137bd2ecfdfb96d80629ec254dadec71bc498c"'''
    contracts = f'''settlement = "{settle}"
{helpers}
native-token = "{w}"
hooks = "0x29fcdbbdffd12fa7724b863991355b82ba8380e2"
balancer-v2-vault = "0xBA12222222228d8Ba445958a75a0704d566BF2C8"'''
    names = [("first", 18891), ("second", 18892)]

    def driver_url(n):
        return "http://127.0.0.1:19099/" + n

    gas = f'gas-estimators = [{{type="Web3"}}, {{type="Driver",url="{driver_url("gasprice")}"}}]'
    drivers = ", ".join(f'{{name="{n}",url="{driver_url(n)}"}}' for n, _ in names)
    native = ", ".join(
        f'{{type="Driver",name="{n}",url="{driver_url(n)}"}}' for n, _ in names
    )
    common = f'''
[partner-fee-registry]
registry-enabled = true
registration-enabled = false
refresh-interval = "30s"
[database]
write-url = "postgresql://hype:{password}@127.0.0.1:15999/hype"
max-connections = 4
[order-quoting]
price-estimation-drivers = [{drivers}]
[price-estimation]
quote-timeout = "11s"
# The driver estimates HYPE by selling the 6-decimal counterasset, USDT0.
amount-to-estimate-prices-with = "100000000"
quote-verification = "enforce"
[price-estimation.balance-overrides.token-overrides.{w}]
type = "SolidityMapping"
target_contract = "{w}"
map_slot = "0x3"
[price-estimation.balance-overrides.token-overrides.{usd}]
type = "SolidityMapping"
target_contract = "{usd}"
map_slot = "0x33"
'''
    book = f'''bind-address = "127.0.0.1:18099"
wait-and-save = true
[shared]
chain-id = 999
{gas}
node-url = "{rpc}"
simulation-node-url = "{rpc}"
[shared.logging]
# The legacy quote warning includes the entire request, including wallet metadata.
filter = "warn,orderbook::api::post_quote=error"
[shared.current-block]
poll-interval = "2s"
[shared.ethrpc]
max-concurrent-requests = 2
[shared.contracts]
{contracts}
[native-price-estimation]
estimators = [[{{type="Forwarder",url="http://127.0.0.1:19199"}}]]
[native-price-estimation.cache]
max-age = "30s"
{common}'''
    auto = f'''node-url = "{rpc}"
simulation-node-url = "{rpc}"
chain-id = 999
{gas}
settlement-deployment-block = {block}
api-address = "127.0.0.1:19199"
metrics-address = "127.0.0.1:19599"
[logging]
filter = "warn"
[contracts]
{contracts}
[current-block]
poll-interval = "2s"
[ethrpc]
max-concurrent-requests = 2
[ethflow]
contracts = ["{flow}"]
indexing-start = {block}
skip-event-sync = false
[fee-policies]
max-partner-fee = 0.01
[[fee-policies.policies]]
kind.price-improvement = {{ factor = 0.80, max-volume-factor = 0.0099 }}
order-class = "market"
[run-loop]
solve-deadline = "20s"
max-winners-per-auction = 1
submission-deadline = 120
[native-price-estimation]
estimators = [[{native}]]
cache-refresh-interval = "15s"
prefetch-time = "30s"
[native-price-estimation.cache]
max-age = "90s"
concurrent-requests = 1
{common}'''
    driver = f'''chain-id = 999
# Sample a longer tip history to reduce sensitivity to isolated high tips.
gas-estimator = {{estimator = "alloy", past-blocks = 60, reward-percentile = 20.0}}
tx-gas-limit = "1000000"
disable-access-list-simulation = true
orderbook-url = "http://127.0.0.1:18099"
[contracts]
gp-v2-settlement = "{settle}"
weth = "{w}"
{helpers}
[submission]
gas-price-cap = "2500000000"
[[submission.mempool]]
url = "{rpc}"
[liquidity]
base-tokens = ["{w}","{usd}"]
'''
    for n, port in names:
        auto += f'''
[[drivers]]
name="{n}"
url="{driver_url(n)}"
address="{solver}"
'''
        driver += f'''
[[solver]]
name="{n}"
endpoint="http://127.0.0.1:{port}"
account="{solver}"
relative-slippage="0.005"
absolute-slippage="10000000000000000"
skip-liquidity=true
manage-native-token={{wrap-address=true,insert-unwraps=true}}
'''
        (out / f"{n}.toml").write_text(f'''node-url = "{rpc}"
settlement = "{settle}"
wrapped-native = "{w}"
wrapped-native-balance-slot = 3
concurrent-requests = 1
internalize-interactions = false
strict-output-simulation = true
strict-market-output-simulation = "all"
[dex]
chain-id = "999"
group = "{n}"
''')
    for k, txt in [("orderbook", book), ("driver", driver), ("autopilot", auto)]:
        (out / f"{k}.toml").write_text(txt)


if __name__ == "__main__":
    out = Path(sys.argv[1])
    os.umask(0o077)
    if out.is_symlink() or out.stat().st_uid != os.getuid() or out.stat().st_mode & 0o077:
        raise ValueError("use a private test directory")


    def read(method, params):
        conn = HTTPConnection("127.0.0.1", 18599, timeout=5)
        try:
            conn.request(
                "POST",
                "/",
                json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}),
                {"Content-Type": "application/json"},
            )
            res = conn.getresponse()
            if res.status != 200:
                raise ValueError("unexpected local RPC response")
            return json.load(res)["result"]
        finally:
            conn.close()


    if (
        not read("web3_clientVersion", []).lower().startswith("anvil")
        or read("eth_chainId", []) != "0x3e7"
    ):
        raise ValueError("HyperEVM fork required")
    block = 55046965
    if (
        read("eth_getBlockByNumber", [hex(block), False])["hash"]
        != "0x56b356afd02f713d2d11883425448917c0c53e14b2395bca1c805df8898a5795"
    ):
        raise ValueError("unexpected block")
    password = (out / "test-only").read_text()
    if len(password) != 36 or not all(c in "0123456789abcdef" for c in password):
        raise ValueError("expected a disposable database")
    render(out, password, block, "0x00000000000000000000000000000000a0000202")
