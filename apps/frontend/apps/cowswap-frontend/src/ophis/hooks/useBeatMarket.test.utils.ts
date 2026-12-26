import { getDefaultStore } from 'jotai'

import { CurrencyAmount, Token } from '@cowprotocol/currency'

import { act, cleanup } from '@testing-library/react'
import { queryClientAtom } from 'jotai-tanstack-query'

import type { ReceiveAmountInfo } from 'modules/trade'

export const USDC = new Token(1, '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', 6, 'USDC')
export const WETH = new Token(1, '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2', 18, 'WETH')

export const sellInfo = (buy: Token, buyAtoms = '1', sellAtoms = '100000000'): ReceiveAmountInfo =>
  ({
    isSell: true,
    amountsToSign: { sellAmount: CurrencyAmount.fromRawAmount(USDC, sellAtoms) },
    afterPartnerFees: { buyAmount: CurrencyAmount.fromRawAmount(buy, buyAtoms) },
  }) as unknown as ReceiveAmountInfo

export const response = (source = 'velora', amountOut = '100', ttl = '5000'): Response =>
  new Response(JSON.stringify({ ok: true, data: { source, amountOut } }), {
    headers: { 'X-Reference-TTL-Ms': ttl },
  })

export const advance = async (ms: number): Promise<void> => {
  await act(() => jest.advanceTimersByTimeAsync(ms))
  await act(() => jest.advanceTimersByTimeAsync(1))
}

export function setupBeatMarketTests(): void {
  beforeEach(() => {
    jest.useFakeTimers()
    jest.spyOn(global, 'fetch').mockResolvedValue(response())
  })

  afterEach(() => {
    cleanup()
    getDefaultStore().get(queryClientAtom).clear()
    jest.restoreAllMocks()
    jest.clearAllTimers()
    jest.useRealTimers()
  })
}
