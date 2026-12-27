import { SupportedChainId } from '@cowprotocol/cow-sdk'
import { UiOrderType } from '@cowprotocol/types'

import { renderHook } from '@testing-library/react'
import { trackGa4Event } from 'ophis/analytics/track'

import { useTradeFlowAnalytics } from './tradeFlowAnalytics'

jest.mock('ophis/analytics/track', () => ({ trackGa4Event: jest.fn() }))

it.each([
  { destinationChainId: SupportedChainId.INK, isBridge: false },
  { destinationChainId: SupportedChainId.BASE, isBridge: true },
])('reports Ink initiation to $destinationChainId without wallet details', ({ destinationChainId, isBridge }) => {
  const { result } = renderHook(useTradeFlowAnalytics)
  result.current.trade({
    chainId: SupportedChainId.INK,
    destinationChainId,
    account: 'private-account',
    recipientAddress: 'private-recipient',
    marketLabel: 'USDT0,USDC',
    orderType: UiOrderType.SWAP,
  })

  expect(trackGa4Event).toHaveBeenLastCalledWith('swap_initiated', {
    chainId: SupportedChainId.INK,
    destinationChainId,
    isBridge,
    order_type: UiOrderType.SWAP,
    token_pair: 'USDT0,USDC',
    is_bridge: isBridge,
  })
})
