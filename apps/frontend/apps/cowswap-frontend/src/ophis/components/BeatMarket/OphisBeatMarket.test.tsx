import { CurrencyAmount, Token } from '@cowprotocol/currency'

import { render } from '@testing-library/react'

import { OphisBeatMarket } from './OphisBeatMarket'

import { useBeatMarket } from '../../hooks/useBeatMarket'

jest.mock('@cowprotocol/ui', () => ({ TokenAmount: () => null }))
jest.mock('modules/trade', () => ({ useGetReceiveAmountInfo: () => null }))
jest.mock('modules/tradeQuote', () => ({ useTradeQuote: () => ({}), isQuoteExpired: () => false }))
jest.mock('modules/usdAmount', () => ({ useUsdAmount: () => ({ value: null }) }))
jest.mock('../../hooks/useBeatMarket')

const token = new Token(1, '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', 6, 'USDC')

it.each(['kyberswap', 'velora'] as const)('names the %s estimate in the savings line', (source) => {
  jest.mocked(useBeatMarket).mockReturnValue({
    status: 'ok',
    source,
    savingBps: 100,
    ophisAmount: CurrencyAmount.fromRawAmount(token, '101000000'),
    marketAmount: CurrencyAmount.fromRawAmount(token, '100000000'),
  })
  const { container } = render(<OphisBeatMarket />)
  const provider = source === 'kyberswap' ? 'KyberSwap' : 'Velora'
  expect(container.textContent).toContain(`Estimated savings ~1.00% vs. ${provider} at quote time`)
  expect(container.querySelector('[title]')?.getAttribute('title')).toContain('Low liquidity')
})
