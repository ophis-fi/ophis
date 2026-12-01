import { useMemo } from 'react'

import { OTC_MAINNET_ASSETS } from '@cowprotocol/common-const'
import { getAddressKey } from '@cowprotocol/cow-sdk'
import { CurrencyAmount, type Token } from '@cowprotocol/currency'

import { useUsdAmount } from 'modules/usdAmount'

import type { OtcReviewedToken } from './otcWriteForm'

const TOKEN_BY_ADDRESS = new Map<string, Token>(
  OTC_MAINNET_ASSETS.map(({ token }) => [getAddressKey(token.address), token]),
)

export interface OtcUsdEstimate {
  value: string | null
  isLoading: boolean
}

export function useOtcUsdAmount(token: OtcReviewedToken | null, amount: bigint | null): OtcUsdEstimate {
  const currency = token ? (TOKEN_BY_ADDRESS.get(getAddressKey(token.address)) ?? null) : null
  const currencyAmount = useMemo(
    () => (currency && amount !== null ? CurrencyAmount.fromRawAmount(currency, amount.toString()) : null),
    [amount, currency],
  )
  const { value, isLoading } = useUsdAmount(currencyAmount)
  return useMemo(() => ({ value: value ? value.toFixed(2) : null, isLoading }), [isLoading, value])
}
