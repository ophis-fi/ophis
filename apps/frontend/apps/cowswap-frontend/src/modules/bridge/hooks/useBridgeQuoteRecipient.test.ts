import { AdditionalTargetChainId, SupportedChainId } from '@cowprotocol/cow-sdk'

import { renderHook } from '@testing-library/react'

import { useBridgeQuoteRecipient } from './useBridgeQuoteRecipient'

const mockAccount = '0x1111111111111111111111111111111111111111'
const resolved = '0x2222222222222222222222222222222222222222'
const bitcoin = 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh'
const mockTrade = jest.fn()
jest.mock('modules/trade', () => ({ useDerivedTradeState: () => mockTrade() }))
jest.mock('modules/tradeQuote', () => ({ BRIDGE_QUOTE_ACCOUNT: '0x3333333333333333333333333333333333333333' }))
jest.mock('@cowprotocol/wallet', () => ({ useWalletInfo: () => ({ account: mockAccount }) }))

it.each(['alice.eth', 'alice.wei'])('uses the resolution of %s only on EVM destinations', (recipient) => {
  const outputCurrency = { chainId: SupportedChainId.MAINNET }
  mockTrade.mockReturnValue({ outputCurrency, recipient })
  const { result, rerender } = renderHook(useBridgeQuoteRecipient)
  expect(result.current).toBeUndefined()
  mockTrade.mockReturnValue({ outputCurrency, recipient, recipientAddress: resolved })
  rerender()
  expect(result.current).toBe(resolved)
  mockTrade.mockReturnValue({ outputCurrency, recipient: null, recipientAddress: resolved })
  rerender()
  expect(result.current).toBe(mockAccount)
  for (const raw of [null, recipient, mockAccount, bitcoin]) {
    mockTrade.mockReturnValue({
      outputCurrency: { chainId: AdditionalTargetChainId.BITCOIN },
      recipient: raw,
      recipientAddress: resolved,
    })
    rerender()
    expect(result.current).toBe(raw === bitcoin ? bitcoin : undefined)
  }
})
