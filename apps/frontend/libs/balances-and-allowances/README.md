# Balances and Allowances

This lib is responsible for fetching balances and allowances for all tokens in the app.

The most of the lib logic is concentrated in the `BalancesAndAllowancesUpdater`.  
The updater depends on two main libraries `@cowprotocol/tokens` and `@cowprotocol/multicall`.  
From tokens lib it gets the list of tokens using `useAllTokens()` hook and does multicall for them using `multicall` lib and just stores results into jotai stores.

## Latest balance reads

Ethereum and Optimism use a public backup for latest-state reads with the default public RPC. A custom primary disables that backup. To opt in, set an HTTPS endpoint in `REACT_APP_NETWORK_BACKUP_URL_1` or `REACT_APP_NETWORK_BACKUP_URL_10`. Browser configuration is public.

## Temporary SWR migration blocker

The native balance, multicall, BFF, allowance and cached permit hooks still share SWR configuration, response types and revalidation with their consumers. The BFF and direct reads feed the same balance state. Moving only the retrying reads to `atomWithQuery` would create a second cache outside the existing pause and revalidation controls, allowing stale values after a fill or a wallet switch. Migrate the hooks and their consumers together, with tests for fill invalidation, focus, account and provider changes, and BFF failover.

## Usage

### Get balances
```ts
import { useTokensBalances } from '@cowprotocol/balances-and-allowances'

const { values: balances, isLoading } = useTokensBalances()
```

Using this hook you even can get balance of the native token, you don't need to use another hook.


### Get allowances
```ts
import { useTokensAllowances } from '@cowprotocol/balances-and-allowances'

const { values: allowances, isLoading } = useTokensAllowances()
```
