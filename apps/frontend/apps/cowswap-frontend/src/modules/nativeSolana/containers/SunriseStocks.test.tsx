import { createStore, Provider } from 'jotai'

import { setupI18n } from '@lingui/core'
import { I18nProvider } from '@lingui/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, type RenderResult } from '@testing-library/react'
import { queryClientAtom } from 'jotai-tanstack-query'
import { ThemeProvider } from 'styled-components/macro'
import { getCowswapTheme } from 'theme'

import { SunriseHistory } from './SunriseHistory.container'
import { SunriseOrderLookup } from './SunriseOrderLookup.container'
import { SunriseStockDetails } from './SunriseStockDetails.container'

import * as api from '../services/sunrise.service'

import type { SolanaConnection } from 'entities/solana'

jest.mock('../services/sunrise.service')
jest.mock('@ophis/solana-sdk', () => ({}))

const mint = 'SPCXxcqXj6e5dJDVNovHN8744zkbhM2bYudU45BimGb'
const i18n = setupI18n({ locale: 'en-US', messages: { 'en-US': {} } })
function open(connection?: SolanaConnection, details = false): RenderResult {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const store = createStore()
  store.set(queryClientAtom, client)
  return render(
    <Provider store={store}>
      <I18nProvider i18n={i18n}>
        <QueryClientProvider client={client}>
          <ThemeProvider theme={getCowswapTheme(false)}>
            {details ? (
              <SunriseStockDetails stock={{ mint, symbol: 'SPCX', name: 'SpaceX', decimals: 6 }} />
            ) : connection ? (
              <SunriseHistory connection={connection} />
            ) : (
              <SunriseOrderLookup />
            )}
          </ThemeProvider>
        </QueryClientProvider>
      </I18nProvider>
    </Provider>,
  )
}

test('allows order lookup without a wallet', async () => {
  open()
  fireEvent.click(screen.getByText('Check a Sunrise order'))
  const tx = '2'.repeat(87)
  jest
    .mocked(api.fetchSunriseOrders)
    .mockResolvedValue([{ orderId: mint, transaction: tx, status: 'PARTIALLY_FILLED', delivered: '42', returned: '2' }])
  fireEvent.change(screen.getByRole('textbox', { name: 'Solana transaction signature' }), { target: { value: tx } })
  fireEvent.click(screen.getByRole('button', { name: 'Check order' }))
  await waitFor(() => expect(screen.getByText(/Partially filled/)).toBeTruthy())
  expect(screen.getByText(/Input returned.*2/)).toBeTruthy()
})

test('retries an unindexed receipt and stops polling after the window until the next manual check', async () => {
  jest.useFakeTimers()
  try {
    open()
    const tx = '2'.repeat(87)
    const lookup = jest.mocked(api.fetchSunriseOrders)
    const pending = { orderId: mint, transaction: tx, status: 'OPEN', delivered: null, returned: null } as const
    lookup.mockClear().mockRejectedValueOnce(Error('not_indexed')).mockResolvedValue([pending])
    fireEvent.click(screen.getByText('Check a Sunrise order'))
    fireEvent.change(screen.getByRole('textbox', { name: 'Solana transaction signature' }), { target: { value: tx } })
    fireEvent.click(screen.getByRole('button', { name: 'Check order' }))
    const advance = async (ms: number): Promise<void> => {
      await act(async () => {
        await jest.advanceTimersByTimeAsync(ms)
      })
    }
    await advance(0)
    expect(lookup).toHaveBeenCalledTimes(1)
    await advance(5000)
    await advance(1)
    expect(lookup).toHaveBeenCalledTimes(2)
    expect(screen.getByText('Open · waiting for a fill')).toBeTruthy()
    await advance(120_000)
    const count = lookup.mock.calls.length
    expect(count).toBeGreaterThan(2)
    await advance(30_000)
    expect(lookup).toHaveBeenCalledTimes(count)
    lookup.mockResolvedValue([{ ...pending, status: 'FILLED', delivered: '5' }])
    fireEvent.click(screen.getByRole('button', { name: 'Check order' }))
    await advance(10)
    expect(screen.getByText('Filled')).toBeTruthy()
    await advance(30_000)
    expect(lookup).toHaveBeenCalledTimes(count + 1)
  } finally {
    jest.useRealTimers()
  }
})

test('restores a previously checked receipt in the same tab only when the lookup is opened', async () => {
  const actual = jest.requireActual<typeof api>('../services/sunrise.service')
  jest.mocked(api.lastSunriseTransaction).mockImplementation(actual.lastSunriseTransaction)
  jest.mocked(api.rememberSunriseTransaction).mockImplementation(actual.rememberSunriseTransaction)
  const tx = '2'.repeat(87)
  const lookup = jest
    .mocked(api.fetchSunriseOrders)
    .mockClear()
    .mockResolvedValue([{ orderId: mint, transaction: tx, status: 'FILLED', delivered: '5', returned: '0' }])
  const view = open()
  fireEvent.click(screen.getByText('Check a Sunrise order'))
  fireEvent.change(screen.getByRole('textbox', { name: 'Solana transaction signature' }), { target: { value: tx } })
  fireEvent.click(screen.getByRole('button', { name: 'Check order' }))
  expect(await screen.findByText('Filled')).toBeTruthy()
  view.unmount()
  open()
  expect(lookup).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByText('Check a Sunrise order'))
  expect(await screen.findByText('Filled')).toBeTruthy()
  expect(lookup).toHaveBeenCalledTimes(2)
  expect((screen.getByRole('textbox', { name: 'Solana transaction signature' }) as HTMLInputElement).value).toBe(tx)
  sessionStorage.clear()
})

test('asks once before reading wallet history and preserves the wallet across pagination', async () => {
  const connection = {
    account: { address: mint, features: ['solana:signMessage'] },
    wallet: { name: 'Test wallet', features: { 'solana:signMessage': {} } },
  } as unknown as SolanaConnection
  const proof = { wallet: mint, issued: Date.now(), signature: 'a'.repeat(128) }
  const sign = jest.mocked(api.signSunriseHistory).mockResolvedValue(proof)
  const history = jest.mocked(api.fetchSunriseHistory)
  history.mockResolvedValueOnce({
    orders: [{ orderId: 'local', transaction: '2'.repeat(87), status: 'OPEN', delivered: null, returned: null }],
    next: 'page2',
  })
  history.mockResolvedValueOnce({ orders: [], next: null })
  open(connection)
  expect(sign).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('My Sunrise orders'))
  fireEvent.click(screen.getByRole('button', { name: 'View my orders' }))
  expect(await screen.findByText('Open · waiting for a fill')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Older orders' }))
  expect(await screen.findByText('No older orders found.')).toBeTruthy()
  expect(sign).toHaveBeenCalledTimes(1)
  expect(history).toHaveBeenLastCalledWith(proof, 'page2', expect.anything())
})

test('displays the dated reported EPS and omits missing metrics', async () => {
  const stock = jest.mocked(api.fetchSunriseStock).mockResolvedValue({
    mint,
    ticker: 'SPCX',
    currency: 'USD',
    exchange: 'Example Exchange',
    marketCap: null,
    earnings: { date: '2026-09-11', value: -0.1 },
    shares: null,
    dividend: null,
  })
  open(undefined, true)
  expect(stock).toHaveBeenCalledWith(mint, expect.anything())
  expect(await screen.findByText('Example Exchange')).toBeTruthy()
  expect(screen.getByText('-$0.10')).toBeTruthy()
  expect(screen.getByText(/2026-09-11/)).toBeTruthy()
  expect(screen.queryByText('Market cap at previous close')).toBeNull()
})
