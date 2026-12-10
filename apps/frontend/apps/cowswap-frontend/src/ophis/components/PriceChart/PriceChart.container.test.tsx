import { getDefaultStore } from 'jotai'
import React from 'react'

import { useWalletInfo } from '@cowprotocol/wallet'

import { i18n } from '@lingui/core'
import { I18nProvider } from '@lingui/react'
import { act, render as rtlRender, waitFor } from '@testing-library/react'
import { queryClientAtom } from 'jotai-tanstack-query'
import { ThemeProvider } from 'styled-components/macro'
import { getCowswapTheme } from 'theme'

import { useDerivedTradeState } from 'modules/trade'
import { getDefillamaPriceChart } from 'modules/usdAmount'

import { PriceChart } from './PriceChart.container'

jest.mock('@cowprotocol/wallet', () => ({
  ...jest.requireActual('@cowprotocol/wallet'),
  useWalletInfo: jest.fn(),
}))

// NOT jest.requireActual on these barrels: `modules/trade` transitively pulls in
// TradeWidgetForm -> RobinhoodAssetContext -> data.ts, which does not load under
// jest. Only the two symbols this component uses are needed.
jest.mock('@cowprotocol/tokens', () => ({ TokenLogo: () => null }))

jest.mock('modules/trade', () => ({
  useDerivedTradeState: jest.fn(),
}))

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

const useWalletInfoMock = useWalletInfo as jest.MockedFunction<typeof useWalletInfo>
const useDerivedTradeStateMock = useDerivedTradeState as jest.MockedFunction<typeof useDerivedTradeState>
const getChartMock = getDefillamaPriceChart as jest.MockedFunction<typeof getDefillamaPriceChart>

// chainId lives on the CURRENCY now: the chart derives it from the token it is
// charting so the two can never disagree during a chain switch.
const WETH = {
  wrapped: { address: '0x4200000000000000000000000000000000000006' },
  address: '0x4200000000000000000000000000000000000006',
  symbol: 'WETH',
  chainId: 10,
}

// The styled panel and the chart's own text colour both read from the theme, so
// render through a provider exactly as the app does.
const THEME = { ...getCowswapTheme(true), text1: '#ffffff' }
const render = (ui: React.ReactElement): ReturnType<typeof rtlRender> =>
  rtlRender(
    <I18nProvider i18n={i18n}>
      <ThemeProvider theme={THEME}>{ui}</ThemeProvider>
    </I18nProvider>,
  )

// `currency` takes null, not undefined, for the no-token case: passing undefined
// to a defaulted parameter substitutes the default, which silently made the
// no-token test render WETH and assert against the wrong thing.
function setup(points: { time: number; value: number }[], currency: unknown = WETH): void {
  useWalletInfoMock.mockReturnValue({ chainId: 10, account: undefined } as never)
  useDerivedTradeStateMock.mockReturnValue({
    inputCurrency: currency,
    outputCurrency: currency && { symbol: 'USDC', chainId: 10 },
  } as never)
  getChartMock.mockResolvedValue(points)
}

describe('PriceChart', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    getDefaultStore().get(queryClientAtom).clear()
  })

  it('keeps range selection available when the selected period is empty', async () => {
    // The empty case is the common one: Robinhood 4663 and MegaETH 4326 are
    // explicitly null in DEFILLAMA_PLATFORMS, and plenty of tokens have no
    // history. An empty shell would imply it is still loading.
    setup([])
    const { container } = render(<PriceChart />)
    await waitFor(() => expect(container.textContent).toContain('No price history for this period.'))
  })

  it('renders nothing when there is no token selected', async () => {
    setup([{ time: 1, value: 1 }], null)
    const { container } = render(<PriceChart />)
    await act(async () => undefined)

    expect(container.querySelector('aside')).toBeNull()
    expect(getChartMock).not.toHaveBeenCalled()
  })

  it('keeps a sub-satoshi pair price visible', async () => {
    setup([{ time: 100, value: 0.0000000002 }])
    const { container } = render(<PriceChart />)
    await waitFor(() => expect(container.textContent).toContain('0.0000000002'))
  })

  it('renders the panel with the symbol and range controls when data arrives', async () => {
    setup([
      { time: 100, value: 1800 },
      { time: 200, value: 1900 },
    ])
    const { container, getByText, getByRole } = render(<PriceChart />)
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
    setup([{ time: 100, value: 1800 }])
    const { getByRole } = render(<PriceChart />)
    await act(async () => undefined)

    expect(getChartMock).toHaveBeenLastCalledWith(10, WETH.address, '1D', expect.anything(), undefined)

    await act(async () => {
      getByRole('button', { name: '1W' }).click()
    })

    expect(getChartMock).toHaveBeenLastCalledWith(10, WETH.address, '7D', expect.anything(), undefined)
  })

  it('destroys the chart on unmount, so the rail does not leak one per remount', async () => {
    setup([{ time: 100, value: 1800 }])
    const { unmount } = render(<PriceChart />)
    await waitFor(() => expect(mockSetData).toHaveBeenCalled())

    expect(mockChartRemove).not.toHaveBeenCalled()
    unmount()
    expect(mockChartRemove).toHaveBeenCalled()
  })
})
