import { useEffect, useMemo, useState } from 'react'

import { AdditionalTargetChainId, getAddressKey } from '@cowprotocol/cow-sdk'

import { useDirectSwapRoutes } from 'common/hooks/useDirectSwapRoutes'
import { useIsLightning } from 'common/hooks/useIsLightning'
import { isNativeBitcoin } from 'common/state/bitcoinNetwork'

import type { BitcoinRail } from './bitcoinRates.service'
import type { Selection } from './useBitcoinQuote'

function assetId({ input, output, disabled }: Selection, sellBtc: boolean): string | undefined {
  const bitcoin = sellBtc ? input : output
  const token = sellBtc ? output : input
  if (disabled || !bitcoin || !token?.isToken || token.decimals !== 6) return
  if (!isNativeBitcoin(bitcoin)) return
  return token.chainId + ':' + getAddressKey(token.address)
}

export function useBitcoinPayment(selection: Selection): {
  directRoutes: boolean
  sellBtc: boolean
  lightning: boolean
  asset?: string
  pairKey: string
  rail: BitcoinRail
  invoice: boolean
  destination: string
  setInvoice(value: string): void
} {
  const { input, output, recipient } = selection
  const directRoutes = useDirectSwapRoutes()
  const sellBtc = input?.chainId === AdditionalTargetChainId.BITCOIN
  const lightning = useIsLightning(sellBtc ? input : output) && directRoutes
  const rail = lightning ? 'Lightning' : 'Bitcoin'
  const asset = directRoutes ? assetId(selection, sellBtc) : undefined
  const pairKey = String(asset) + ':' + sellBtc + ':' + rail
  const [bolt, setInvoice] = useState('')
  useEffect(() => setInvoice(''), [pairKey])
  const invoice = lightning && !sellBtc
  const destination = invoice ? bolt : (recipient ?? '')
  return useMemo(
    () => ({ directRoutes, sellBtc, lightning, asset, pairKey, rail, invoice, destination, setInvoice }),
    [directRoutes, sellBtc, lightning, asset, pairKey, rail, invoice, destination],
  )
}
