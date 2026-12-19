#!/usr/bin/env python3
"""Prepare production files offline; activation requires a fresh verified deployment."""
import argparse
import json
import os
from pathlib import Path
import secrets
import subprocess
import time
import tempfile
import stat
try:
    import tomllib
except ImportError:  # Python 3.9 on the existing operator host.
    import tomli as tomllib
import yaml

HERE = Path(__file__).resolve().parent
OUT = HERE / 'generated'
USDC = '0x3600000000000000000000000000000000000000'
SENTINEL = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE'


def render(active=False):
    if not active:
        for name in ['receipts.json', 'verified.json']:
            assert not (OUT / name).exists(), 'Refusing to overwrite deployed release configuration: ' + name
        if (OUT / 'activation.json').exists():
            assert json.loads((OUT / 'activation.json').read_text()).get('active') is False, 'Refusing to overwrite active release configuration'
    plan = json.loads((OUT / 'plan.json').read_text())
    subprocess.run(['node', '-e', "const p=require('./plan.cjs');p.checkHash(JSON.parse(require('fs').readFileSync('./generated/plan.json')))"], cwd=HERE, check=True)
    c, cfg = plan['contracts'], plan['config']
    verified = json.loads((OUT / 'verified.json').read_text()) if (OUT / 'verified.json').exists() else None
    if active:
        assert verified and verified['planHash'] == plan['hash'] and verified['localOnly'] is False
        from datetime import datetime
        assert 0 <= time.time() - datetime.fromisoformat(verified['verifiedAt'].replace('Z', '+00:00')).timestamp() < 3600, 'Re-run verify.cjs before activation'
        assert verified['contracts'] == c and verified['solver'] == cfg['solver']
    gas_price_cap = cfg['maxFeePerGas']
    if active and (OUT / 'driver.toml').exists():
        # Runtime fee changes must survive rendering without rewriting the deployment plan.
        gas_price_cap = tomllib.loads((OUT / 'driver.toml').read_text())['submission']['gas-price-cap']
    assert isinstance(gas_price_cap, str) and gas_price_cap.isascii() and gas_price_cap.isdigit()
    assert 0 < int(gas_price_cap) <= 100_000_000_000, 'Runtime gas price exceeds the release cap'
    # These service credentials must be readable by Compose/Postgres, but only
    # by the operator on the host. Create private files BEFORE writing secrets;
    # atomic replacement also avoids truncation and following destination links.
    directory = OUT.lstat()
    assert stat.S_ISDIR(directory.st_mode) and directory.st_uid == os.getuid(), 'Private operator-owned output directory required'
    OUT.chmod(0o700)
    def write(name, value):
        with tempfile.NamedTemporaryFile(mode='w', dir=OUT, delete=False) as pending:
            temporary = Path(pending.name)
            try:
                pending.write(value)
                pending.flush()
                os.fsync(pending.fileno())
                os.replace(temporary, OUT / name)
            finally:
                temporary.unlink(missing_ok=True)
    for name in ['postgres-password', 'service-token']:
        if not (OUT / name).exists():
            write(name, secrets.token_hex(32))
    password = (OUT / 'postgres-password').read_text().strip()
    assert len(password) == 64 and all(x in '0123456789abcdef' for x in password)
    # Compose reads this on the host; database/migration container UIDs need not
    # read a host-owned 0600 bind-mounted secret file.
    write('database.env', f'POSTGRES_PASSWORD={password}\nFLYWAY_PASSWORD={password}\n')
    token = (OUT / 'service-token').read_text().strip()
    write('services.env', f'OPHIS_INTER_SERVICE_AUTH_TOKEN={token}\n')
    rpc = 'http://rpc-proxy:4000/main/evm/5042'
    lanes = ['uniswap-v3', 'kyberswap', 'archery', 'aero', 'uniswap-v4', 'sushiswap-v3']
    # SushiSwap v3's Arc USDC/EURC pools hold dust (2026-11-20: the 1 bp pool is out
    # of range, the 1% pool ~$5) and its USDC->EURC simulation runs out of gas, so
    # trade quotes skip it to save reads. It still bids in auctions and native prices.
    quote_lanes = [name for name in lanes if name != 'sushiswap-v3']
    price_drivers = ', '.join(f'{{name = "{name}", url = "http://driver:11088/{name}"}}' for name in quote_lanes)
    drivers = '\n'.join(f'[[drivers]]\nname = "{name}"\nurl = "http://driver:11088/{name}"\naddress = "{cfg["solver"]}"' for name in lanes)
    # Try two broad-coverage sources first; retain the other venues as fallback.
    # Executable auctions still compete across all six lanes; trade quotes across five.
    native_estimators = ', '.join('[' + ', '.join(f'{{type = "Driver", name = "{name}", url = "http://driver:11088/{name}"}}' for name in stage) + ']' for stage in [lanes[:2], lanes[2:]])
    contracts = '\n'.join(f'{key} = "{c[value]}"' for key, value in [('settlement', 'settlement'), ('balances', 'Balances'), ('signatures', 'Signatures'), ('hooks', 'HooksTrampoline'), ('balancer-v2-vault', 'vault')]) + f'\nnative-token = "{USDC}"\n'
    common = f'''[partner-fee-registry]
# Preserve operator-provisioned recipients; public registration remains closed.
registry-enabled = true
registration-enabled = false
refresh-interval = "30s"
[database]
write-url = "postgresql://arc:{password}@postgres:5432/arc"
max-connections = 4
[order-quoting]
price-estimation-drivers = [{price_drivers}]
[price-estimation]
amount-to-estimate-prices-with = "1000000"
quote-timeout = "10s"
quote-verification = "enforce-when-possible"
[price-estimation.balance-overrides.token-overrides.{USDC}]
type = "ArcUsdc"
'''
    orderbook = f'''bind-address = "0.0.0.0:8080"
wait-and-save = true
unsupported-tokens = ["{SENTINEL}"]
[shared]
chain-id = 5042
node-url = "{rpc}"
simulation-node-url = "{rpc}"
[shared.current-block]
poll-interval = "30s"
[shared.ethrpc]
max-concurrent-requests = 2
[shared.contracts]
{contracts}
[native-price-estimation]
estimators = [[{{type = "Forwarder", url = "http://autopilot:12088"}}]]
{common}
[banned-users]
addresses-file = "/sanctions/addresses.json"
snapshot-max-age = "24h"'''
    deployment_block = verified['settlementDeploymentBlock'] if active else 0
    autopilot = f'''node-url = "{rpc}"
simulation-node-url = "{rpc}"
chain-id = 5042
settlement-deployment-block = {deployment_block}
api-address = "0.0.0.0:12088"
metrics-address = "0.0.0.0:9587"
unsupported-tokens = ["{SENTINEL}"]
[contracts]
{contracts}
[current-block]
poll-interval = "30s"
[ethrpc]
max-concurrent-requests = 2
[ethflow]
contracts = []
skip-event-sync = false
{drivers}
[fee-policies]
max-partner-fee = 0.01
# Same market-order policy as OP, Unichain and Robinhood. The shared autopilot
# substitutes 50% / 20 bps for Arc USDC/EURC; appData supplies the 1 bp base.
[[fee-policies.policies]]
kind.price-improvement = {{ factor = 0.80, max-volume-factor = 0.0099 }}
order-class = "market"
[run-loop]
solve-deadline = "20s"
max-delay = "15s"
max-winners-per-auction = 1
submission-deadline = {cfg['submissionDeadlineBlocks']}
[native-price-estimation]
estimators = [{native_estimators}]
results-required = 2
cache-refresh-interval = "30s"
prefetch-time = "30s"
[native-price-estimation.cache]
max-age = "5m"
concurrent-requests = 1
{common}
[banned-users]
addresses-file = "/sanctions/addresses.json"
snapshot-max-age = "24h"'''
    account = (f'{{ guarded = {{ path = "/run/secrets/solver-key" }}, settlement-targets = [{{ address = "{c["settlement"]}", selectors = ["0x13d79a0b"] }}], require-zero-value = true }}' if active else f'"{cfg["solver"]}"')
    solver_lanes = '\n'.join(f'''[[solver]]
name = "{name}"
endpoint = "http://{name}:7877"
account = {account}
relative-slippage = "0.01"
absolute-slippage = "1000000000000000000"
skip-liquidity = true
manage-native-token = {{wrap-address = false, insert-unwraps = false}}
''' for name in lanes)
    driver = f'''chain-id = 5042
# Use the node's current gas price; Alloy's 2x base-fee estimate exceeds Arc's reviewed cap.
gas-estimator = {{estimator = "web3"}}
tx-gas-limit = "{cfg['gasLimit']}"
disable-access-list-simulation = true
orderbook-url = "http://orderbook:8080"
[contracts]
gp-v2-settlement = "{c['settlement']}"
weth = "{USDC}"
balances = "{c['Balances']}"
signatures = "{c['Signatures']}"
{solver_lanes}
[submission]
gas-price-cap = "{gas_price_cap}"
[[submission.mempool]]
url = "{rpc}"
additional-tip-percentage = 0.0
[liquidity]
base-tokens = ["{USDC}"]
'''
    solver = f'''node-url = "{rpc}"
settlement = "{c['settlement']}"
wrapped-native = "{USDC}"
concurrent-requests = 1
internalize-interactions = false
strict-output-simulation = true
strict-market-output-simulation = "all"
[dex]
chain-id = "5042"
venue = "uniswap-v3"
'''
    kyberswap = solver.replace('venue = "uniswap-v3"', 'client-id = "ophis"')
    configs = [('orderbook', orderbook), ('autopilot', autopilot), ('driver', driver), ('kyberswap', kyberswap)]
    configs.extend((name, solver.replace('venue = "uniswap-v3"', f'venue = "{name}"')) for name in lanes if name != 'kyberswap')
    for name, content in configs:
        tomllib.loads(content)
        write(name + '.toml', content)
    erpc = yaml.safe_load((HERE.parent / 'erpc.yaml').read_text())
    # Driver mempools also read nonces here. Preserve two-voter reads; only the
    # official public upstream may relay a signed transaction, with no retry.
    upstream = erpc['projects'][0]['upstreams'][0]
    upstream['allowMethods'] = [*upstream['allowMethods'], 'eth_sendRawTransaction']
    write('erpc.yaml', yaml.safe_dump(erpc, sort_keys=False))
    write('frontend.env', f'''REACT_APP_ARC_ENABLED={str(active).lower()}
REACT_APP_CCTP_ENABLED={str(active).lower()}
REACT_APP_ARC_LOCAL=false
REACT_APP_ARC_SETTLEMENT={c['settlement']}
REACT_APP_ARC_VAULT_RELAYER={c['vaultRelayer']}
REACT_APP_ARC_ORDERBOOK_URL={cfg['orderbookUrl']}
''')
    write('nginx.conf', '''events {}
http {
  server_tokens off;
  map $http_origin $allowed_origin {
    default "";
    "''' + cfg['frontendOrigin'] + '''" $http_origin;
    "''' + cfg['explorerOrigin'] + '''" $http_origin;
  }
  # A warm EURC quote needs ~40 two-voter reads; every read needs one non-keyed
  # voter. Free voters (3 x 120/min) plus dRPC (250/min) beside Validation Cloud
  # carry ~12 quotes/min (2026-11-20: with dRPC at 50/min, ~10/min saturated).
  # ponytail: twelve quotes/min globally; expand only after measured RPC headroom.
  limit_req_zone arc-quotes zone=quotes:1m rate=12r/m;
  # Only the loopback-published tunnel can reach this port externally. Cloudflare
  # overwrites this header; a local operator already controls the whole service.
  map $http_cf_connecting_ip $client_ip {
    "" $binary_remote_addr;
    default $http_cf_connecting_ip;
  }
  limit_req_zone $client_ip zone=reads:1m rate=3r/s;
  server {
    listen 8080;
    # Docker DNS, re-resolved per request: a recreated orderbook gets a new address.
    resolver 127.0.0.11 valid=10s ipv6=off;
    set $orderbook http://orderbook:8080;
    client_max_body_size 256k;
    limit_req_status 429;
    add_header Access-Control-Allow-Origin $allowed_origin always;
    add_header Vary Origin always;
    add_header Access-Control-Allow-Headers "Content-Type" always;
    add_header Access-Control-Allow-Methods "GET, POST, PUT, DELETE, OPTIONS" always;
    if ($request_method = OPTIONS) { return 204; }
    location ~ ^/api/v1/quote(?:/draft)?$ {
      # Smooth token/amount changes: two requests can wait, at most 10 seconds.
      limit_req zone=quotes burst=2;
      error_page 429 = @quote_busy;
      proxy_hide_header Access-Control-Allow-Origin;
      proxy_pass $orderbook;
    }
    location @quote_busy {
      default_type application/json;
      add_header Access-Control-Allow-Origin $allowed_origin always;
      add_header Access-Control-Expose-Headers "Retry-After" always;
      add_header Vary Origin always;
      add_header Retry-After "5" always;
      return 429 '{"errorType":"TooManyRequests","description":"Arc quote capacity is busy. Please retry in 5 seconds."}';
    }
    location /api/v1/ {
      limit_req zone=reads burst=6 nodelay;
      proxy_hide_header Access-Control-Allow-Origin;
      proxy_pass $orderbook;
    }
    location = /api/v2/trades {
      limit_req zone=reads burst=6 nodelay;
      proxy_hide_header Access-Control-Allow-Origin;
      proxy_pass $orderbook;
    }
    location / { return 404; }
  }
}
''')
    write('activation.json', json.dumps({'active': active, 'planHash': plan['hash']}))
    print('Rendered verified active release.' if active else 'Rendered inactive release preview; no signer and no public frontend activation.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--activate', action='store_true')
    render(parser.parse_args().activate)
