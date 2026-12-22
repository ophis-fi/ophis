import { getChainInfo, NATIVE_CURRENCIES } from '@cowprotocol/common-const'
import { AdditionalTargetChainId, SupportedChainId } from '@cowprotocol/cow-sdk'
import { CurrencyAmount } from '@cowprotocol/currency'

import { render, renderHook, screen } from '@testing-library/react'

import { AddressLink } from 'common/pure/AddressLink'

import { useBridgingRecipientToConfirm } from './useBridgingRecipientToConfirm'

const mockAccount = '0x1111111111111111111111111111111111111111'
const bitcoin = AdditionalTargetChainId.BITCOIN
const btc = NATIVE_CURRENCIES[bitcoin]
const eth = NATIVE_CURRENCIES[SupportedChainId.MAINNET]
const recipient = 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh'
const mockSwap = {
  outputCurrency: btc,
  outputCurrencyAmount: CurrencyAmount.fromRawAmount(btc, '10000'),
  recipient: null as string | null,
}

jest.mock('@cowprotocol/wallet', () => ({
  useWalletInfo: () => ({ account: mockAccount }),
  useIsSmartContractWallet: () => true,
}))
jest.mock('./useSwapDerivedState', () => ({ useSwapDerivedState: () => mockSwap }))
jest.mock('modules/tradeQuote', () => ({
  ...jest.requireActual('../../tradeQuote/utils/quoteDeadline'),
  useTradeQuote: () => ({ isLoading: false }),
}))
jest.mock('modules/trade/hooks/useIsCurrentTradeBridging', () => ({ useIsCurrentTradeBridging: () => true }))

beforeEach(() => {
  mockSwap.outputCurrency = btc
  mockSwap.outputCurrencyAmount = CurrencyAmount.fromRawAmount(btc, '10000')
  mockSwap.recipient = null
})

it('requires a valid destination even when the previous pair left an amount in the form', () => {
  const { result, rerender } = renderHook(useBridgingRecipientToConfirm)
  expect(result.current).toBeUndefined()
  for (const address of [mockAccount, '', recipient.slice(0, -1) + 'a']) {
    mockSwap.recipient = address
    rerender()
    expect(result.current).toBeUndefined()
  }
  mockSwap.recipient = recipient
  rerender()
  expect(result.current).toBe(recipient)
  mockSwap.outputCurrencyAmount = CurrencyAmount.fromRawAmount(eth, '1')
  rerender()
  expect(result.current).toBeUndefined()
  mockSwap.outputCurrency = eth
  mockSwap.recipient = null
  rerender()
  expect(result.current).toBe(mockAccount)
})

it('links only addresses valid for the selected network and keeps Ethereum on Ophis Explorer', () => {
  const { rerender } = render(<AddressLink address={mockAccount} chainId={bitcoin} />)
  expect(screen.queryByRole('link')).toBeNull()
  rerender(<AddressLink address={recipient} chainId={bitcoin} />)
  expect(screen.getByRole('link').getAttribute('href')).toBe(getChainInfo(bitcoin).explorer + '/address/' + recipient)
  rerender(<AddressLink address={recipient} chainId={1} />)
  expect(screen.queryByRole('link')).toBeNull()
  rerender(<AddressLink address={mockAccount} chainId={1} />)
  expect(screen.getByRole('link').getAttribute('href')).toBe('https://explorer.ophis.fi/address/' + mockAccount)
})
