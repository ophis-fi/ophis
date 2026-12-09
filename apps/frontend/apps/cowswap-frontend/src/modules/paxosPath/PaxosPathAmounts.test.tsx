import { CurrencyAmount, Token } from '@cowprotocol/currency'

import { render } from '@testing-library/react'
import { PAXOS_PATH_ASSETS, paxosPathToken } from 'entities/paxosPath'

import { useUsdAmount } from 'modules/usdAmount'

import { savedTransfer } from './paxosPath.test-utils'
import { PaxosPathAmount, PaxosPathQuoteAmounts } from './PaxosPathAmounts.container'

jest.mock('@cowprotocol/common-hooks', () => ({
  ...jest.requireActual('@cowprotocol/common-hooks'),
  useMediaQuery: () => false,
}))
jest.mock('modules/usdAmount', () => ({ useUsdAmount: jest.fn() }))
jest.mock('modules/bridge', () => ({
  TokenAmountDisplay: jest.requireActual('../bridge/pure/TokenAmountDisplay').TokenAmountDisplay,
}))
jest.mock('@cowprotocol/tokens', () => ({
  TokenLogo: ({ token }: { token: Token & { logoURI?: string } }) => (
    <i data-token={`${token.chainId}:${token.address}:${token.logoURI}`} />
  ),
}))

const usd = new Token(1, '0x0000000000000000000000000000000000000001', 6, 'USD')
const priced = jest.mocked(useUsdAmount)
const token = (amount: Parameters<typeof useUsdAmount>[0]): unknown[] => {
  const currency = amount?.currency as Token
  return [currency.chainId, currency.address, currency.decimals, currency.symbol]
}
const shown = (container: HTMLElement): (string | null)[] =>
  Array.from(container.querySelectorAll('[data-token]'), (logo) => logo.getAttribute('data-token'))

beforeEach(() => jest.clearAllMocks())

it('shows the fee and the net amount in the token the wallet receives, priced as the same asset on Ethereum', () => {
  priced.mockImplementation((amount) => ({
    value: CurrencyAmount.fromRawAmount(usd, amount?.toExact() === '0.02' ? '20000' : '3960000'),
    isLoading: false,
  }))
  const { container } = render(<PaxosPathQuoteAmounts quote={savedTransfer} />)
  expect(priced.mock.calls.map(([amount]) => [token(amount), amount?.toExact()])).toEqual([
    [[1, paxosPathToken(1, 'USDG'), 6, 'USDG'], '0.02'],
    [[1, paxosPathToken(1, 'USDG'), 6, 'USDG'], '3.96'],
  ])
  // Shown as the destination token, with the asset's own logo.
  expect(shown(container)).toEqual(Array(2).fill(`4663:${paxosPathToken(4663, 'USDG')}:${PAXOS_PATH_ASSETS.USDG.logo}`))
  expect(container.querySelectorAll('.fiat-amount')).toHaveLength(2)
  expect(container.textContent).toMatch(/0\.02\s*USDG.*\$0\.02.*3\.96\s*USDG.*\$3\.96/)
})

it("converts PATH units into each token's own decimals, and never fabricates a USD value", () => {
  priced.mockReturnValue({ value: null, isLoading: false })
  // PATH carries 6 decimals for every asset. PAXG has 18 on chain.
  const { container } = render(<PaxosPathAmount units={1_500_000n} asset="PAXG" chainId={8453} />)
  const [amount] = priced.mock.calls[0]
  expect(token(amount)).toEqual([1, paxosPathToken(1, 'PAXG'), 18, 'PAXG'])
  expect(amount?.quotient.toString()).toBe('1500000000000000000')
  expect(shown(container)).toEqual([`8453:${paxosPathToken(8453, 'PAXG')}:${PAXOS_PATH_ASSETS.PAXG.logo}`])
  expect(container.querySelectorAll('.fiat-amount')).toHaveLength(0)
  expect(container.textContent).toMatch(/^1\.5\s*PAXG$/)
})
