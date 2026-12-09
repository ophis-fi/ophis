import { ReactNode, useMemo } from 'react'

import { TokenWithLogo } from '@cowprotocol/common-const'
import { SupportedChainId } from '@cowprotocol/cow-sdk'
import { CurrencyAmount, Token } from '@cowprotocol/currency'

import { PAXOS_PATH_ASSETS, paxosPathToken, type PaxosPathAsset } from 'entities/paxosPath'

import { TokenAmountDisplay } from 'modules/bridge'
import { useUsdAmount } from 'modules/usdAmount'

import { paxosPathTokenAmount, type PaxosPathQuote } from './paxosPath.service'

interface PaxosPathAmountProps {
  /** PATH Messenger units. */
  units: bigint
  asset: PaxosPathAsset
  chainId: number
}

/** A PATH amount in its token on that network, with its USD value when the app has a price. */
export function PaxosPathAmount({ units, asset, chainId }: PaxosPathAmountProps): ReactNode {
  const [amount, priced] = useMemo(() => {
    const { decimals, name, logo } = PAXOS_PATH_ASSETS[asset]
    // With the asset's own logo: some of these tokens are not in a token list yet.
    const on = (chainId: number): CurrencyAmount<Token> =>
      CurrencyAmount.fromRawAmount(
        TokenWithLogo.fromToken(
          { chainId, address: paxosPathToken(chainId, asset), decimals, symbol: asset, name },
          logo,
        ),
        paxosPathTokenAmount(units, asset).toString(),
      )
    // Priced as the same asset on Ethereum, which every price source knows. PATH moves it one
    // for one, and the newer networks have no price yet: PAXG on Robinhood Chain, for one.
    return [on(chainId), on(SupportedChainId.MAINNET)]
  }, [units, asset, chainId])
  const usdValue = useUsdAmount(priced).value
  return <TokenAmountDisplay displaySymbol currencyAmount={amount} usdValue={usdValue} />
}

/** What Paxos keeps and what arrives, shown before the irreversible burn. */
export function PaxosPathQuoteAmounts({ quote }: { quote: PaxosPathQuote }): ReactNode {
  const { asset, destination: chainId } = quote
  return (
    <dl>
      <dt>Paxos delivery fee</dt>
      <dd>
        <PaxosPathAmount units={BigInt(quote.fee)} asset={asset} chainId={chainId} />
      </dd>
      <dt>You receive about</dt>
      <dd>
        <PaxosPathAmount units={BigInt(quote.amount) - BigInt(quote.fee)} asset={asset} chainId={chainId} />
      </dd>
    </dl>
  )
}
