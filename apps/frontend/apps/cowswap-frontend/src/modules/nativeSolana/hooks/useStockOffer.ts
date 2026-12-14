import { useAtomValue } from 'jotai'
import { useMemo, useState } from 'react'

import { areAddressesEqual } from '@cowprotocol/cow-sdk'

import { OPHIS_SOLANA_CONFIG, solanaConnectionAtom } from 'entities/solana'

import { mainnetUsdc } from '../services/assets.service'

import type { SunrisePrice } from './useSunrisePreview'
import type { SunriseMarket } from '../services/sunrise.service'
import type { StockRequest } from '../services/sunriseTrade.service'

export function pairedStock(
  form: { sellMint: string; buyMint: string },
  buy?: SunriseMarket,
  sell?: SunriseMarket,
): SunriseMarket | undefined {
  if (areAddressesEqual(form.sellMint, mainnetUsdc.mint)) return buy
  if (areAddressesEqual(form.buyMint, mainnetUsdc.mint)) return sell
  return undefined
}

function useStockWallet(): boolean {
  const connection = useAtomValue(solanaConnectionAtom)
  const signing = connection?.wallet.features?.['solana:signTransaction']
  return (
    OPHIS_SOLANA_CONFIG?.chain === 'solana:mainnet' &&
    !!signing?.supportedTransactionVersions?.includes(1) &&
    !!connection?.account.features.includes('solana:signTransaction')
  )
}

export function useStockOffer(
  stock: SunriseMarket | undefined,
  buy: boolean,
  price: SunrisePrice,
  canQuote: boolean,
): {
  order?: StockRequest
  setOrder: (value: StockRequest | undefined) => void
  trade?: () => void
} {
  const [order, setOrder] = useState<StockRequest>()
  const supported = useStockWallet()
  const enabled = supported && canQuote && price.quote?.canTrade && stock?.decimals === 6
  const mint = stock?.mint
  const symbol = stock?.symbol
  const amount = String(price.atoms)
  const trade = useMemo(() => {
    if (!enabled || !mint || !symbol) return undefined
    return () => setOrder({ mint, symbol, direction: buy ? 'buy' : 'sell', amount })
  }, [enabled, mint, symbol, buy, amount])
  return useMemo(() => ({ order, setOrder, trade }), [order, trade])
}
