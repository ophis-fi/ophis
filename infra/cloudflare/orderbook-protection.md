# Public orderbook access

Preserve the other rules on the ophis.fi zone. Keep the existing API rate limit
and hostname restrictions. Disable only the relevant new rule for rollback.

## Block registration and private APIs

Use Block first in the custom ruleset. Public partner lookups by address,
signed referral code requests, quotes and orders remain outside this rule.

```text
(http.host in {"optimism-mainnet.ophis.fi" "arc-mainnet.ophis.fi" "robinhood-mainnet.ophis.fi" "hyperevm.ophis.fi"} and (lower(http.request.uri.path) in {"/api/v1/partners" "/api/v1/partners/" "/restricted"} or starts_with(lower(http.request.uri.path), "/restricted/")))
```

With registration disabled the orderbook omits that route. Without credentials
it also omits restricted routes. For approved private use, mount separate
read-only secret files with independently generated random tokens of at least
32 bytes. Set `operator-token-file` for diagnostics or `partner-fee-feed-token-file`
for the accrual reader under `[api]`. Include only the token in each file.
Restart the orderbook to rotate. Restrict connectivity to private HTTPS and
send the corresponding bearer credential in the Authorization header.
Keep the public block in place. Never use a crawler exemption on a private API.

## HyperEVM release

Keep the supervised pilot on loopback. Before publishing `hyperevm.ophis.fi`,
include that host in the registration and private API block. Include it
in the existing non-API path block if that rule allows all Ophis API paths.
Check that the rate limit covers POST requests to `/api/v1/orders` on this
host. Keep a zone-wide path match unchanged. If the order-posting branch
lists hostnames, add only this host and preserve the intent branch, threshold
and action. Leave the page challenge separate.
Restrict the origin to the orderbook. Allow GET for version, native prices,
order details and status, account and transaction orders, trades (v1 and v2)
and app data. Allow POST for quotes, orders and
`/api/hyperevm/ready`, PUT for app data by hash and DELETE for cancellations.
Reject all other paths and methods after normalization, except required CORS
preflights from approved frontends. Bypass caching for readiness and account
data. Check that admission fails closed when the supervisor stops. Keep RPC,
metrics, signing, solver and database listeners private.

## Challenge automated page visits

Use Managed Challenge last. This rule targets document requests and landing
pages. Cloudflare verifies the crawler exception. Client strings alone cannot
prove identity. Check Security Events for false positives after changing it.

```text
(http.host in {"ophis.fi" "www.ophis.fi" "docs.ophis.fi" "swap.ophis.fi" "explorer.ophis.fi"} and http.request.method eq "GET" and not cf.client.bot and (http.request.uri.path in {"/" "/docs" "/docs/"} or any(http.request.headers["sec-fetch-dest"][*] eq "document")) and (http.user_agent eq "" or lower(http.user_agent) contains "headlesschrome" or lower(http.user_agent) contains "scrapy/" or lower(http.user_agent) contains "selenium" or lower(http.user_agent) contains "python-requests/" or lower(http.user_agent) contains "python-urllib/"))
```
