import type { ReactNode } from 'react'

import { ButtonPrimary } from '@cowprotocol/ui'

import { Trans } from '@lingui/react/macro'
import { OPHIS_SOLANA_CONFIG } from 'entities/solana'
import { ArrowUpRight } from 'react-feather'

import { SunriseHistory } from './SunriseHistory.container'
import { SunriseOrderLookup } from './SunriseOrderLookup.container'

import { Disclosures } from '../pure/SunriseDisclosures.styled'
import { SunriseNotice } from '../pure/SunriseNotice.pure'
import * as form from '../pure/SwapForm.styled'
import { privateSettlementEnabled } from '../services/privateSettlement.service'

import type { SunrisePrice } from '../hooks/useSunrisePreview'
import type { SolanaConnection } from 'entities/solana'

export function SunrisePriceAction({
  price,
  symbol,
  invalid,
  trade,
}: {
  price: SunrisePrice
  symbol: string
  invalid: boolean
  trade?: () => void
}): ReactNode {
  const { quotedInput, sellSymbol } = price
  return (
    <>
      {invalid && !price.atoms && (
        <form.Helper role="status">
          <Trans>Enter a positive amount within the token’s precision.</Trans>
        </form.Helper>
      )}
      {price.error ? (
        <form.Helper role="alert">
          <SunriseNotice error={price.error} />
        </form.Helper>
      ) : null}
      {price.expired && (
        <form.Helper role="status">
          <Trans>Price expired. Request a fresh quote.</Trans>
        </form.Helper>
      )}
      {price.quote ? (
        <>
          {quotedInput && (
            <form.Helper>
              <Trans>
                Quoted input · {quotedInput} {sellSymbol}
              </Trans>
            </form.Helper>
          )}
          {trade ? (
            <ButtonPrimary type="button" onClick={trade}>
              <Trans>Review Sunrise order</Trans>
            </ButtonPrimary>
          ) : (
            <>
              <form.Helper>
                <Trans>Select {symbol} on Sunrise and review the new price there.</Trans>
              </form.Helper>
              <ButtonPrimary as="a" href="https://app.sunrise.xyz/" target="_blank" rel="noopener noreferrer">
                <Trans>Open Sunrise to trade</Trans> <ArrowUpRight size={18} aria-hidden="true" />
              </ButtonPrimary>
            </>
          )}
        </>
      ) : (
        <ButtonPrimary type="button" disabled={!price.atoms || price.loading} onClick={() => void price.refresh()}>
          {!price.atoms ? (
            <Trans>Enter an amount</Trans>
          ) : price.loading ? (
            <Trans>Getting price…</Trans>
          ) : (
            <Trans>Get Sunrise price</Trans>
          )}
        </ButtonPrimary>
      )}
    </>
  )
}

export function SunriseOrders({ connection }: { connection?: SolanaConnection | null }): ReactNode {
  if (OPHIS_SOLANA_CONFIG?.chain !== 'solana:mainnet' || privateSettlementEnabled) return null
  return (
    <Disclosures>
      {connection?.account.features.includes('solana:signMessage') &&
        connection.wallet.features['solana:signMessage'] && (
          <SunriseHistory key={connection.wallet.name + connection.account.address} connection={connection} />
        )}
      <SunriseOrderLookup />
    </Disclosures>
  )
}
