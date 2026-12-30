#!/usr/bin/env python3
"""Read-only Ophis checks. Send only fixed messages to the local Alertmanager."""
import argparse
import json
import posixpath
import re
import subprocess
import sys
import tomllib
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

FEE_SAFE = '0x858f0F5eE954846D47155F5203c04aF1819eCeF8'
OWNERS = {
    '0x0494f503912c101bfd76b88e4f5d8a33de284d1a',
    '0x746ad9c63cca6d3a8588731d60fb87deab4da46a',
    '0xbec5b03ffdcac50071693e87bfdb88baa6710199',
}
RPC = 'https://mainnet.optimism.io'
# Alertmanager deduplicates by labels. Never put request data or secrets in a label.
ORDERBOOK = re.compile(r'request_summary method="(\w+)" uri="([^"]*)" user_agent=.* status=(\d{3}) elapsed=')
NGINX = re.compile(r'^\S+ - \S+ \[[^]]+\] "(\w+) (\S+) HTTP/[\d.]+" (\d{3}) ')
DB_QUERY = '''PGOPTIONS="-c default_transaction_read_only=on -c statement_timeout=5000" \
psql -XAt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "${POSTGRES_DB:-$POSTGRES_USER}" \
-c "SELECT COALESCE(json_agg(json_build_array(encode(recipient,'hex'),label,max_volume_bps,status::text) ORDER BY recipient)::text,'[]') FROM partner_fee_recipients"'''


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


# Monitoring must not follow a changed asset or receiver to another destination.
HTTP = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())


def run(*args):
    return subprocess.run(args, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                          timeout=12, text=True, errors='replace').stdout.strip()


def requests(lines, pattern):
    hits = {}
    restricted = 0
    for line in lines:
        match = pattern.search(line)
        if not match:
            continue
        method, uri, status = match.groups()
        path = urllib.parse.unquote(uri.split('?', 1)[0]).lower()
        path = posixpath.normpath('/' + path.lstrip('/'))
        if method == 'OPTIONS':
            continue
        if path == '/api/v1/partners' and method == 'POST':
            hits['FeeRegistrationAttempt'] = 'A client requested fee wallet registration.'
        elif path == '/restricted' or path.startswith('/restricted/'):
            # Only trust the origin marker after the status, outside client-controlled fields.
            if pattern is ORDERBOOK and status.startswith('2') and ' restricted_authorized=true ' in line[match.end():]:
                continue
            restricted += 1
        else:
            continue
        if status.startswith('2'):
            hits['UnexpectedApiSuccess'] = 'A locked API returned success. Review access and the fee registry immediately.'
    if restricted >= 3:
        hits['RestrictedProbes'] = 'At least three requests to restricted APIs in five minutes.'
    return hits


def check_logs(container, pattern):
    # Bound memory even during a flood. Report a truncated window explicitly.
    result = subprocess.run(['docker', 'logs', '--tail', '10000', '--since', '5m', container],
                            check=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                            timeout=15, text=True, errors='replace')
    lines = result.stdout.splitlines()
    hits = requests(lines, pattern)
    if len(lines) >= 10000:
        hits['LogWindowTruncated'] = 'Log volume exceeded the security check window. Review recent traffic.'
    return hits


def registry(book, db, config):
    flags = tomllib.loads(run('docker', 'exec', book, 'cat', config))['partner-fee-registry']
    hits = {}
    if flags.get('registration-enabled') is not False or flags.get('registry-enabled') is not True:
        hits['FeePolicyChanged'] = 'Self-registration or fee registry enforcement changed.'
    approved = [['40d5faafb4540fb1f8f0af5b293425d11cd07fb4', 'mtpelerin', 50, 'active']]
    if json.loads(run('docker', 'exec', db, 'sh', '-ec', DB_QUERY)) != approved:
        hits['FeeRegistryChanged'] = 'The fee registry no longer matches the approved recipient, label, cap and status.'
    return hits


def safe():
    if run('cast', 'chain-id', '--rpc-url', RPC) != '10':
        raise ValueError('Wrong network')

    def read(signature, *args):
        return json.loads(run('cast', 'call', FEE_SAFE, signature, *args, '--json', '--rpc-url', RPC))

    owners, = read('getOwners()(address[])')
    threshold, = read('getThreshold()(uint256)')
    sentinel = '0x' + '0' * 39 + '1'
    modules, cursor = read('getModulesPaginated(address,uint256)(address[],address)', sentinel, '1')
    if (len(owners) != 3 or {o.lower() for o in owners} != OWNERS or
            int(threshold) != 2 or modules or cursor != sentinel):
        return {'FeeSafeChanged': 'Optimism fee Safe owners, threshold or enabled modules changed.'}
    return {}


def fetch(url, limit):
    request = urllib.request.Request(url, headers={'User-Agent': 'Ophis-Security-Monitor/1.0 (+https://ophis.fi)'})
    with HTTP.open(request, timeout=12) as res:
        data = res.read(limit + 1)
        if len(data) > limit:
            raise ValueError('Oversize response')
        return data.decode()


def frontend():
    origin = 'https://swap.ophis.fi'
    path, = re.findall(r'src="(/static/app-[\w-]+\.js)"', fetch(origin + '/', 500000))
    # A presence check complements the exact source assignments checked in CI.
    if fetch(origin + path, 16000000).count(FEE_SAFE) < 2:
        return {'SwapRecipientChanged': 'The live swap bundle lost an expected fee recipient literal.'}
    return {}


def sdk():
    script = fetch('https://cdn.jsdelivr.net/npm/@ophis/sdk@latest/dist/partner-fee.js', 250000)
    if re.findall(r"^export const OPHIS_PARTNER_FEE_RECIPIENT = '([^']+)';$", script, re.M) != [FEE_SAFE]:
        return {'SdkRecipientChanged': 'The public SDK fee recipient declaration changed.'}
    return {}


def firewall(now):
    # Scope the query to the block rule. Never collect IPs, headers or query strings.
    credentials = Path.home() / '.config/ophis/security-watch.json'
    if credentials.stat().st_mode & 0o077:
        raise PermissionError('Private file required')
    config = json.loads(credentials.read_text())
    query = """query SecurityEvents($zone: string, $filter: FirewallEventsAdaptiveFilter_InputObject) {
      viewer { zones(filter: {zoneTag: $zone}) {
        firewallEventsAdaptive(filter: $filter, limit: 100, orderBy: [datetime_DESC]) {
          clientRequestHTTPMethodName clientRequestPath
        }
      } }
    }"""
    filters = {'action': 'block', 'ruleId': config['rule'],
               'datetime_geq': (now - timedelta(minutes=5)).strftime('%Y-%m-%dT%H:%M:%SZ'),
               'datetime_lt': now.strftime('%Y-%m-%dT%H:%M:%SZ')}
    body = {'query': query, 'variables': {'zone': config['zone'], 'filter': filters}}
    request = urllib.request.Request('https://api.cloudflare.com/client/v4/graphql', json.dumps(body).encode(),
                                     {'Content-Type': 'application/json', 'Authorization': 'Bearer ' + config['token']})
    with HTTP.open(request, timeout=12) as res:
        data = json.load(res)
    if data.get('errors'):
        raise ValueError('Cloudflare query failed')
    zone, = data['data']['viewer']['zones']
    events = zone['firewallEventsAdaptive']
    hits = {}
    restricted = 0
    for event in events:
        path = event['clientRequestPath'].lower().rstrip('/')
        method = event['clientRequestHTTPMethodName']
        if method == 'POST' and path == '/api/v1/partners':
            hits['FirewallRegistration'] = 'Cloudflare blocked a fee wallet registration request.'
        elif method != 'OPTIONS' and (path == '/restricted' or path.startswith('/restricted/')):
            restricted += 1
    if restricted >= 3 or len(events) == 100:
        hits['FirewallProbes'] = 'Repeated blocks on private API paths in five minutes. Check Cloudflare Security Events.'
    return hits


def monitor(host, notify, now):
    checks = []
    chains = ['optimism', 'arc'] if host == 'mini' else ['robinhood']
    for chain in chains:
        arc = chain == 'arc'
        prefix = 'ophis-arc' if arc else chain + '-mainnet'
        book = prefix + '-orderbook-1'
        db = prefix + ('-postgres-1' if arc else '-db-1')
        checks.append((chain, 'Registry', registry, (book, db, '/config/orderbook.toml' if arc else '/orderbook.toml')))
        checks.append((chain, 'Orderbook', check_logs, (book, ORDERBOOK)))
        if arc:
            checks.append((chain, 'Ingress', check_logs, ('ophis-arc-api-1', NGINX)))
    if host == 'mini':
        checks.append(('edge', 'Firewall', firewall, (now,)))
    if host == 'mini' and (not notify or now.minute % 5 == 0):
        checks.extend([('optimism', 'Safe', safe, ()), ('global', 'Swap', frontend, ()), ('global', 'Sdk', sdk, ())])

    alerts = []
    for chain, name, check, args in checks:
        try:
            hits = check(*args)
        except Exception as exc:
            print(chain, name, type(exc).__name__, file=sys.stderr)
            hits = {name + 'CheckFailed': name + ' monitoring failed. Coverage is incomplete.'}
        for event, message in hits.items():
            print(chain, event, message)
            alerts.append({
                'labels': {'alertname': 'Ophis' + event, 'severity': 'critical', 'chain': chain, 'category': 'security'},
                'annotations': {'summary': message, 'description': 'Inspect ' + name + ' on ' + host + '.'},
                'startsAt': now.isoformat(),
                'endsAt': (now + timedelta(minutes=7)).isoformat(),
            })
    if notify and alerts:
        port = 9094 if host == 'mini' else 9097
        request = urllib.request.Request(f'http://127.0.0.1:{port}/api/v2/alerts', json.dumps(alerts).encode(),
                                         {'Content-Type': 'application/json'})
        with HTTP.open(request, timeout=8) as response:
            if response.status // 100 != 2:
                raise RuntimeError('Alertmanager rejected alerts')
    print(now.isoformat(), host, len(checks), 'checks,', len(alerts), 'alerts')
    return len(alerts)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('host', choices=['mini', 'cadia'])
    parser.add_argument('--notify', action='store_true', help='Enable the existing Telegram route')
    options = parser.parse_args()
    count = monitor(options.host, options.notify, datetime.now(timezone.utc))
    sys.exit(1 if count and not options.notify else 0)
