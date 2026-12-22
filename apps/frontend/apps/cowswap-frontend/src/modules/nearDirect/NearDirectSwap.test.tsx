import { ReactNode } from 'react'

import { Currency, CurrencyAmount, Token } from '@cowprotocol/currency'

import { render, screen } from '@testing-library/react'

import { NearDirectSwap } from './NearDirectSwap.container'

jest.mock('common/hooks/useDirectSwapRoutes', () => ({ useDirectSwapRoutes: () => true }))
jest.mock('common/hooks/useSwapRecoveryPage', () => ({ useSwapRecoveryPage: () => true }))

const mockResolved = { recipient: '0x2222222222222222222222222222222222222222', refundTo: 'refund' }
jest.mock('./hooks/useNearSwapAddresses', () => ({ useNearSwapAddresses: () => mockResolved }))
const mockLimits = { min: 5, max: 42.5 }
jest.mock('modules/tradeSlippage', () => ({ useSlippageConfig: () => mockLimits }))
const mockCompare = jest.fn().mockReturnValue({})
const mockRoute = jest.fn().mockReturnValue({})
jest.mock('./hooks/useBitcoinDepositQuote', () => ({ useBitcoinDepositQuote: (props: unknown) => mockCompare(props) }))
jest.mock('modules/bitcoinSwap', () => ({ useBitcoinRoute: (props: unknown) => mockRoute(props) }))
const mockSetQuoteParams = jest.fn()
jest.mock('ophis/components/AssetSwap/AssetSwapFields', () => ({ AssetSwapFields: () => null }))
jest.mock('./nearDirect.styled', () => ({ ReviewPanel: ({ children }: { children: ReactNode }) => <>{children}</> }))
jest.mock('modules/tradeQuote', () => ({ useSetTradeQuoteParams: (params: unknown) => mockSetQuoteParams(params) }))

const mockInput = new Token(143, '0x1111111111111111111111111111111111111111', 6, 'USDC')
const mockSelection = { input: mockInput, output: null as Currency | null, amount: '0.123456789' }
jest.mock('./hooks/useNearFundingBalance', () => ({ useNearFundingBalance: () => null }))
jest.mock('./nearDirect.atoms', () => ({ nearTokensAtom: jest.requireActual('jotai').atom({ data: [] }) }))
jest.mock('./hooks/useNearSwapSelection', () => ({
  useNearSwapSelection: () => ({ selection: mockSelection, recipient: 'alice.eth' }),
}))
jest.mock('./nearSwapAssets.utils', () => ({
  findNearToken: jest.fn(() => ({ blockchain: 'eth' })),
  nearTokenPickerOptions: jest.fn(),
}))
jest.mock('modules/trade', () => ({
  TradeWidget: ({
    inputCurrencyInfo,
    slots,
  }: {
    inputCurrencyInfo: { amount: CurrencyAmount<Currency> }
    slots: { topContent: ReactNode; bottomContent(): ReactNode }
  }) => (
    <>
      <span data-testid="displayed">{inputCurrencyInfo.amount.toExact()}</span>
      {slots.topContent}
      {slots.bottomContent()}
    </>
  ),
}))
jest.mock('./NearSwapDetails.container', () => ({
  NearSwapDetails: ({ amount }: { amount: string }) => <span data-testid="quoted">{amount}</span>,
}))

it('quotes exactly the amount displayed after token precision is applied', () => {
  render(<NearDirectSwap initial={mockSelection} onExit={jest.fn()} />)
  expect(screen.queryByRole('button')).toBeNull()
  expect(mockSetQuoteParams).toHaveBeenCalledWith({ amount: null })
  expect(screen.getByTestId('displayed').textContent).toBe('0.123456')
  expect(screen.getByTestId('quoted').textContent).toBe(screen.getByTestId('displayed').textContent)
})

it('uses the same resolved address for both Bitcoin quotes', () => {
  render(<NearDirectSwap initial={mockSelection} onExit={jest.fn()} />)
  expect(mockCompare).toHaveBeenCalledWith(expect.objectContaining({ ...mockResolved, slippage: 42 }))
  expect(mockRoute).toHaveBeenCalledWith(expect.objectContaining({ recipient: mockResolved.recipient }))
})

it.each([
  [100.2, 102, 101],
  [5, 120, 100],
  [42.1, 42.9, null],
])('chooses a whole basis point between %s and %s or excludes the quote', (min, max, slippage) => {
  Object.assign(mockLimits, { min, max })
  render(<NearDirectSwap initial={mockSelection} onExit={jest.fn()} />)
  expect(mockCompare).toHaveBeenLastCalledWith(expect.objectContaining({ slippage }))
})
