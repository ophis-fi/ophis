import { getDefaultStore } from 'jotai'
import React from 'react'

import {
  HYPEREVM_CHAIN_ID,
  HYPEREVM_USDT0,
  NATIVE_CURRENCIES,
  NATIVE_CURRENCY_ADDRESS,
  USDC_MAINNET,
} from '@cowprotocol/common-const'
import { AdditionalTargetChainId } from '@cowprotocol/cow-sdk'
import { Token } from '@cowprotocol/currency'

import { i18n } from '@lingui/core'
import { I18nProvider } from '@lingui/react'
import { act, render as rtlRender, waitFor } from '@testing-library/react'
import { queryClientAtom } from 'jotai-tanstack-query'
import { ThemeProvider } from 'styled-components/macro'
import { getCowswapTheme } from 'theme'

import { getDefillamaPriceChart } from 'modules/usdAmount'

import { PriceChart } from './PriceChart.container'

jest.mock('@cowprotocol/common-utils', () => ({
  ...jest.requireActual('@cowprotocol/common-utils'),
  getWrappedToken: (token: Token) => (token === mockHype ? mockWrapped : token),
}))

jest.mock('@cowprotocol/tokens', () => ({ TokenLogo: () => null }))

jest.mock('modules/usdAmount', () => ({
  getDefillamaPriceChart: jest.fn(),
}))

// jsdom has no canvas, and lightweight-charts draws into one. The component's
// contract under test is which panel state it chooses, not what it paints, so
// the library is stubbed with a shape that records cleanup.
// `mock`-prefixed so jest's hoisting of jest.mock() above these declarations is
// allowed: the factory may not close over any other out-of-scope variable.
const mockChartRemove = jest.fn()
const mockSetData = jest.fn()
jest.mock('lightweight-charts', () => ({
  createChart: () => ({
    addAreaSeries: () => ({ setData: mockSetData }),
    timeScale: () => ({ fitContent: jest.fn() }),
    applyOptions: jest.fn(),
    remove: mockChartRemove,
  }),
}))

const getChartMock = getDefillamaPriceChart as jest.MockedFunction<typeof getDefillamaPriceChart>

const mockHype = new Token(HYPEREVM_CHAIN_ID, NATIVE_CURRENCY_ADDRESS, 18, 'HYPE')
const mockWrapped = new Token(HYPEREVM_CHAIN_ID, '0x5555555555555555555555555555555555555555', 18, 'WHYPE')
const WETH = new Token(10, '0x4200000000000000000000000000000000000006', 18, 'WETH')
const bitcoin = NATIVE_CURRENCIES[AdditionalTargetChainId.BITCOIN]

// The styled panel and the chart's own text colour both read from the theme, so
// render through a provider exactly as the app does.
const THEME = { ...getCowswapTheme(true), text1: '#ffffff' }
const render = (ui: React.ReactElement): ReturnType<typeof rtlRender> =>
  rtlRender(
    <I18nProvider i18n={i18n}>
      <ThemeProvider theme={THEME}>{ui}</ThemeProvider>
    </I18nProvider>,
  )

describe('PriceChart', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    getDefaultStore().get(queryClientAtom).clear()
  })

  it.each([
    { side: 'buying', sell: USDC_MAINNET, buy: bitcoin },
    { side: 'selling', sell: bitcoin, buy: USDC_MAINNET },
  ])('shows BTC/USD when $side native Bitcoin', async ({ sell, buy }) => {
    getChartMock.mockResolvedValue([
      { time: 100, value: 45000 },
      { time: 200, value: 46000 },
    ])
    const { container } = render(<PriceChart sell={sell} buy={buy} />)
    await waitFor(() => expect(mockSetData).toHaveBeenCalled())
    expect(getChartMock).toHaveBeenLastCalledWith(
      AdditionalTargetChainId.BITCOIN,
      bitcoin.address,
      '1D',
      expect.anything(),
      undefined,
    )
    expect(container.querySelector('#ophis-price-chart-title')?.textContent).toBe('BTC / USD')
    expect(container.textContent).toContain('Sample low$45,000.00')
    expect(container.textContent).toContain('Sample high$46,000.00')
  })

  it.each([
    [mockHype, HYPEREVM_USDT0, mockWrapped.address, HYPEREVM_USDT0.address],
    [HYPEREVM_USDT0, mockHype, HYPEREVM_USDT0.address, mockWrapped.address],
  ] as const)('shows HYPE while looking up both market contracts for %s', async (sell, buy, base, quote) => {
    const fetcher = jest.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: false } as Response)
    try {
      getChartMock.mockResolvedValue([{ time: 100, value: 1 }])
      const { container } = render(<PriceChart sell={sell} buy={buy} />)
      await waitFor(() => expect(container.textContent).toContain('Not enough history. Try another range.'))
      expect(mockSetData).not.toHaveBeenCalled()
      expect(getChartMock).toHaveBeenCalledWith(999, base, '1D', expect.anything(), quote)
      expect(container.querySelector('#ophis-price-chart-title')?.textContent).toBe(`${sell.symbol} / ${buy.symbol}`)
    } finally {
      fetcher.mockRestore()
    }
  })

  it('does not use native Bitcoin history for an ERC-20 with the same symbol', async () => {
    const token = new Token(1, WETH.address, 8, 'BTC')
    getChartMock.mockResolvedValue([])
    render(<PriceChart sell={token} buy={null} />)
    await waitFor(() => expect(getChartMock).toHaveBeenCalledWith(1, token.address, '1D', expect.anything(), undefined))
  })

  it('keeps range selection available when the selected period is empty', async () => {
    // The empty case is the common one: Robinhood 4663 and MegaETH 4326 are
    // explicitly null in DEFILLAMA_PLATFORMS, and plenty of tokens have no
    // history. An empty shell would imply it is still loading.
    getChartMock.mockResolvedValue([])
    const { container } = render(<PriceChart sell={WETH} buy={null} />)
    await waitFor(() => expect(container.textContent).toContain('No price history for this period.'))
  })

  it('renders nothing when there is no token selected', async () => {
    const { container } = render(<PriceChart sell={null} buy={null} />)
    await act(async () => undefined)

    expect(container.querySelector('aside')).toBeNull()
    expect(getChartMock).not.toHaveBeenCalled()
  })

  it('keeps a sub-satoshi pair price visible', async () => {
    getChartMock.mockResolvedValue([{ time: 100, value: 0.0000000002 }])
    const { container } = render(<PriceChart sell={WETH} buy={null} />)
    await waitFor(() => expect(container.textContent).toContain('0.0000000002'))
  })

  it('renders the panel with the symbol and range controls when data arrives', async () => {
    getChartMock.mockResolvedValue([
      { time: 100, value: 1800 },
      { time: 200, value: 1900 },
    ])
    const { container, getByText, getByRole } = render(<PriceChart sell={WETH} buy={null} />)
    await waitFor(() => expect(mockSetData).toHaveBeenCalled())

    expect(container.querySelector('aside')).not.toBeNull()
    expect(getByText('WETH')).toBeTruthy()
    // Latest point drives the headline price.
    expect(container.textContent).toContain('1,900')
    expect(container.textContent).toContain('Sample low$1,800.00')
    expect(container.textContent).toContain('Sample high$1,900.00')
    for (const range of ['1H', '1D', '1W', '1M']) {
      expect(getByRole('button', { name: range })).toBeTruthy()
    }
  })

  it('defaults to 1D and refetches when another range is picked', async () => {
    getChartMock.mockResolvedValue([{ time: 100, value: 1800 }])
    const { getByRole } = render(<PriceChart sell={WETH} buy={null} />)
    await act(async () => undefined)

    expect(getChartMock).toHaveBeenLastCalledWith(10, WETH.address, '1D', expect.anything(), undefined)

    await act(async () => {
      getByRole('button', { name: '1W' }).click()
    })

    expect(getChartMock).toHaveBeenLastCalledWith(10, WETH.address, '7D', expect.anything(), undefined)
  })

  it('destroys the chart on unmount, so the rail does not leak one per remount', async () => {
    getChartMock.mockResolvedValue([{ time: 100, value: 1800 }])
    const { unmount } = render(<PriceChart sell={WETH} buy={null} />)
    await waitFor(() => expect(mockSetData).toHaveBeenCalled())

    expect(mockChartRemove).not.toHaveBeenCalled()
    unmount()
    expect(mockChartRemove).toHaveBeenCalled()
  })
})
