# Swap savings comparison

The widget requests a reference from `POST /api/beat-market` for a final, valid, same-chain sell quote. It compares the full sell amount the user would sign and the Ophis output after fees with the highest valid external output for that same input. External estimates exclude network costs. A missing comparison leaves the order and solver auction unchanged.

## Pages configuration

- Store `KYBERSWAP_API_KEY` as a Pages secret. Without it, the function uses the public client-ID endpoint. With it, only the [authenticated gateway](https://docs.kyberswap.com/developer-guide/aggregator-api/aggregator-api-specification/evm-swaps) receives the key. A rejected key does not trigger an anonymous retry. For local testing, keep the secret in the ignored root `.dev.vars`, outside the frontend.
- Velora participates by default on supported networks. The comparison uses country metadata only to separate cache entries. If a provider declines a request, the function uses any other valid result. If neither provider returns a valid result, the widget hides the estimate.
- Before a production release, verify [Velora API eligibility](https://www.velora.xyz/terms/terms-of-use) and [shared capacity](https://www.velora.xyz/docs/integrate/rate-limits.md). The server requests indicative prices without passing the visitor’s IP or wallet. An upstream success cannot establish end-user eligibility.
- Check `OPHIS_BEAT_MARKET_RATE_LIMITER` in the target environment. The fallback per-IP limit, provider cooldowns and one-second Velora spacing apply per running Worker instance. They cannot enforce a global quota.

## Verification

Run `pnpm typecheck:functions` and `pnpm test:functions`. For a read-only smoke check, compare a listed pair twice with the same chain, addresses and sell amount. A cache hit returns the same provider and output with a shorter `X-Reference-TTL-Ms`. The reuse window is at most five seconds. The browser subtracts transport and parsing time, using `X-Reference-Elapsed-Ms` to avoid counting the server wait twice. Only HTTP 429 pauses requests across inputs. Pages handles upstream cooldowns separately for each provider. The browser shares requests in progress and retains a paired estimate only while that same Ophis quote is valid.

Check `market_reference` events for the provider, status, numeric error code when available, reason, elapsed milliseconds, chain, token addresses and Cloudflare location. A failure can coexist with a successful comparison from the other provider. Never log request bodies, raw upstream errors, wallet addresses, IPs or credentials.
