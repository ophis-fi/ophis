# Public orderbook access

Two custom rules apply to the ophis.fi zone. Keep the existing API rate limit
and hostname restrictions. Disable only the relevant new rule for rollback.

## Block registration and private APIs

Use Block first in the custom ruleset. Public partner lookups by address,
signed referral code requests, quotes and orders remain outside this rule.

```text
(http.host in {"optimism-mainnet.ophis.fi" "arc-mainnet.ophis.fi" "robinhood-mainnet.ophis.fi"} and (lower(http.request.uri.path) in {"/api/v1/partners" "/api/v1/partners/" "/restricted"} or starts_with(lower(http.request.uri.path), "/restricted/")))
```

With registration disabled the orderbook omits that route. Without credentials
it also omits restricted routes. For approved private use, mount separate
read-only secret files with independently generated random tokens of at least
32 bytes. Set `operator-token-file` for diagnostics or `partner-fee-feed-token-file`
for the accrual reader under `[api]`. Include only the token in each file.
Restart the orderbook to rotate. Restrict connectivity to private HTTPS and
send the corresponding bearer credential in the Authorization header.
Keep the public block in place. Never use a crawler exemption on a private API.

## Challenge automated page visits

Use Managed Challenge last. This rule targets document requests and landing
pages. Cloudflare verifies the crawler exception. Client strings alone cannot
prove identity. Check Security Events for false positives after changing it.

```text
(http.host in {"ophis.fi" "www.ophis.fi" "docs.ophis.fi" "swap.ophis.fi" "explorer.ophis.fi"} and http.request.method eq "GET" and not cf.client.bot and (http.request.uri.path in {"/" "/docs" "/docs/"} or any(http.request.headers["sec-fetch-dest"][*] eq "document")) and (http.user_agent eq "" or lower(http.user_agent) contains "headlesschrome" or lower(http.user_agent) contains "scrapy/" or lower(http.user_agent) contains "selenium" or lower(http.user_agent) contains "python-requests/" or lower(http.user_agent) contains "python-urllib/"))
```
