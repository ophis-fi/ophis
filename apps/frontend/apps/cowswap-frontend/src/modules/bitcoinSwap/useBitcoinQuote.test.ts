import { getDefaultStore } from 'jotai'
import { createElement, type ReactElement, type ReactNode } from 'react'

import { NATIVE_CURRENCIES } from '@cowprotocol/common-const'
import { AdditionalTargetChainId } from '@cowprotocol/cow-sdk'
import { CurrencyAmount, Token } from '@cowprotocol/currency'

import { act, render, renderHook, waitFor } from '@testing-library/react'
import { queryClientAtom } from 'jotai-tanstack-query'
import { SwapQuotePanelContext } from 'ophis/mobile/swapQuotePanel.context'

import { BitcoinNetworkContext, type BitcoinNetwork } from 'common/state/bitcoinNetwork'

import { useBitcoinQuote, type Selection } from './useBitcoinQuote'
import { useBitcoinRoute } from './useBitcoinRoute'

jest.mock('./BitcoinRoute.container', () => ({ ReviewButton: () => null, PreviewButton: () => null }))

let mockVault = false
jest.mock('./bitcoinStorage.service', () => ({ storedVault: () => mockVault }))
const mockEstimate = jest.fn()
const mockDiscover = jest.fn(async () => ({ pairs: [] }))
let mockDirectRoutes = true
jest.mock('common/hooks/useDirectSwapRoutes', () => ({ useDirectSwapRoutes: () => mockDirectRoutes }))
jest.mock('common/hooks/useSwapRecoveryPage', () => ({ useSwapRecoveryPage: () => true }))
jest.mock('./bitcoinRates.service', () => ({
  coins: [{ chain: '1', tokenId: '0x1111111111111111111111111111111111111111' }],
  coinId: (coin: { chain: string; tokenId: string }) => coin.chain + ':' + coin.tokenId,
  discoverBitcoinPairs: mockDiscover,
  pairFor: () => true,
  destinationValid: (_: unknown, recipient: string) => !!recipient,
  payableInvoice: () => true,
  estimateBitcoin: mockEstimate,
}))

const btc = NATIVE_CURRENCIES[AdditionalTargetChainId.BITCOIN]
const usdc = new Token(1, '0x1111111111111111111111111111111111111111', 6, 'USDC')
const sell: Selection = { input: usdc, output: btc, amount: CurrencyAmount.fromRawAmount(usdc, '50000000') }
const quote = (): unknown => ({
  at: Date.now(),
  quote: { net_target_amount: '50000', protocol_fee: 8, network_fee: 4, gasless_network_fee: 1 },
})

beforeEach(() => {
  mockDirectRoutes = true
  mockVault = false
  getDefaultStore().get(queryClientAtom).clear()
  mockDiscover.mockClear()
  mockEstimate.mockReset().mockImplementation(async () => quote())
})

it('keeps ETH and lookalike tokens out of the Bitcoin provider', async () => {
  const eth: Selection = { ...sell, input: NATIVE_CURRENCIES[1] }
  const { result, rerender } = renderHook(useBitcoinQuote, { initialProps: eth })
  expect(result.current.supported).toBe(false)
  rerender({ ...sell, input: new Token(1, '0x2222222222222222222222222222222222222222', 6, 'USDC') })
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 450))
  })
  expect(result.current.supported).toBe(false)
  expect(mockDiscover).not.toHaveBeenCalled()
  expect(mockEstimate).not.toHaveBeenCalled()
})

it('automatically picks the larger net payout for the same sell amount and currency', async () => {
  const { result, rerender } = renderHook(useBitcoinQuote, { initialProps: sell })
  await waitFor(() => expect(result.current.active).toBe(true))
  expect(mockEstimate).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ rail: 'Bitcoin', sellBtc: false }),
    50000000n,
    undefined,
  )
  rerender({ ...sell, alternative: CurrencyAmount.fromRawAmount(btc, '60000') })
  expect(result.current.active).toBe(false)
  rerender({ ...sell, alternative: CurrencyAmount.fromRawAmount(btc, '49999') })
  expect(result.current.active).toBe(true)
  rerender({ ...sell, alternative: CurrencyAmount.fromRawAmount(btc, '50000') })
  expect(result.current.active).toBe(false)
  rerender({ ...sell, alternative: CurrencyAmount.fromRawAmount(usdc, '999999') })
  expect(result.current.active).toBe(true)
  rerender({ ...sell, preview: CurrencyAmount.fromRawAmount(btc, '999999') })
  expect(result.current.active).toBe(false)
  rerender({ ...sell, comparing: true })
  expect(result.current.comparing).toBe(true)
  rerender(sell)
  expect(result.current.comparing).toBe(false)
  expect(mockEstimate).toHaveBeenCalledTimes(1)
})

it('drops late responses on amount changes and keeps the original bridge available on failure', async () => {
  let complete: (value: unknown) => void = () => undefined
  mockEstimate
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve
        }),
    )
    .mockRejectedValueOnce(Error())
  const { result, rerender } = renderHook(useBitcoinQuote, { initialProps: sell })
  await waitFor(() => expect(mockEstimate).toHaveBeenCalledTimes(1))
  rerender({ ...sell, amount: CurrencyAmount.fromRawAmount(usdc, '10000000') })
  await act(async () => complete(quote()))
  expect(result.current.price.estimate).toBeUndefined()
  await waitFor(() => expect(result.current.price.failed).toBe(true))
  expect(result.current.active).toBe(false)
})

it('uses only Lightning quotes in either direction and keeps invoices separate from addresses', async () => {
  let network: BitcoinNetwork = 'Lightning'
  function wrapper({ children }: { children: ReactNode }): ReactElement {
    return createElement(BitcoinNetworkContext.Provider, { value: [network, jest.fn()] }, children)
  }
  const { result, rerender } = renderHook(useBitcoinQuote, { initialProps: sell, wrapper })
  act(() => result.current.setInvoice('lnbc'))
  expect(result.current.invoice).toBe(true)
  await waitFor(() =>
    expect(mockEstimate).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ rail: 'Lightning' }),
      50000000n,
      'lnbc',
    ),
  )
  rerender({ input: btc, output: usdc, amount: CurrencyAmount.fromRawAmount(btc, '20123'), recipient: '0x1234' })
  expect(result.current.invoice).toBe(false)
  expect(result.current.destination).toBe('0x1234')
  expect(result.current.price.estimate).toBeUndefined()
  await waitFor(() =>
    expect(mockEstimate).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ rail: 'Lightning', sellBtc: true }),
      20123n,
      undefined,
    ),
  )
  rerender({ ...sell, alternative: CurrencyAmount.fromRawAmount(btc, '60000') })
  expect(result.current.destination).toBe('')
  expect(result.current.active).toBe(true)
  network = 'Bitcoin'
  rerender({ ...sell, recipient: 'bc1test' })
  expect(result.current.destination).toBe('bc1test')
  expect(result.current.invoice).toBe(false)
  expect(result.current.price.estimate).toBeUndefined()
})

it('never offers an on-chain transfer if Lightning is unavailable', async () => {
  const wrapper = ({ children }: { children: ReactNode }): ReactElement =>
    createElement(BitcoinNetworkContext.Provider, { value: ['Lightning', jest.fn()] }, children)
  const { result, rerender } = renderHook(useBitcoinQuote, {
    initialProps: { ...sell, input: NATIVE_CURRENCIES[1] } as Selection,
    wrapper,
  })
  expect(result.current).toMatchObject({ active: true, invoice: true, supported: false, valid: false })
  mockEstimate.mockRejectedValueOnce(Error())
  rerender({ ...sell, alternative: CurrencyAmount.fromRawAmount(btc, '60000') })
  await waitFor(() => expect(result.current.price.failed).toBe(true))
  expect(result.current).toMatchObject({ active: true, invoice: true, comparing: false })
})

it('ranks reverse quotes in stablecoin base units', async () => {
  const reverse: Selection = { input: btc, output: usdc, amount: CurrencyAmount.fromRawAmount(btc, '20123') }
  const { result, rerender } = renderHook(useBitcoinQuote, { initialProps: reverse })
  await waitFor(() => expect(result.current.active).toBe(true))
  rerender({ ...reverse, alternative: CurrencyAmount.fromRawAmount(usdc, '50001') })
  expect(result.current.active).toBe(false)
  rerender({ ...reverse, alternative: CurrencyAmount.fromRawAmount(usdc, '49999') })
  expect(result.current.active).toBe(true)
})

it('labels the selected provider, distinguishes previews and hides recovery on first use', async () => {
  let panel: HTMLDivElement | null = document.createElement('div')
  const wrapper = ({ children }: { children: ReactNode }): ReactElement =>
    createElement(SwapQuotePanelContext.Provider, { value: panel }, children)
  const { result, rerender } = renderHook(useBitcoinRoute, { initialProps: sell, wrapper })
  expect(result.current.recovery).toBeFalsy()
  expect(result.current.manage).toBeDefined()
  expect(result.current.provider).toBeNull()
  await waitFor(() => expect(result.current.provider).toBeTruthy())
  const provider = (): ReactElement => createElement('div', null, result.current.provider)
  const view = render(provider())
  expect(view.container.textContent).toBe('ProviderSatora')
  expect(result.current.quoteSource).toBeNull()
  const payout = CurrencyAmount.fromRawAmount(btc, '60000')
  rerender({ ...sell, alternative: payout, alternativeProvider: 'Near Intents' })
  view.rerender(provider())
  expect(view.container.textContent).toBe('ProviderNEAR Intents')
  rerender({ ...sell, comparing: true })
  expect(result.current.provider).toBeNull()
  rerender({ ...sell, input: NATIVE_CURRENCIES[1], preview: payout })
  view.rerender(provider())
  expect(view.container.textContent).toBe('Estimate fromNEAR Intents')
  panel = null
  rerender({ ...sell, input: NATIVE_CURRENCIES[1], preview: payout })
  expect(result.current.provider).toBeNull()
  view.rerender(createElement('div', null, result.current.quoteSource))
  expect(view.container.textContent).toBe('Estimate from NEAR Intents')
})

it('shows both net payouts and quoted costs, while keeping a better preview outside review', async () => {
  const preview = CurrencyAmount.fromRawAmount(btc, '50001')
  const initialProps: Selection = { ...sell, preview, withdrawal: '93', seconds: 119 }
  const { result, rerender } = renderHook(useBitcoinRoute, { initialProps })
  await waitFor(() => expect(result.current.routes).toBeTruthy())
  const rows = render(createElement('div', null, result.current.routes))
  expect(rows.container.querySelector('[data-btc-route]')?.getAttribute('data-btc-route')).toBe('NEAR Intents')
  expect(rows.container.textContent).toMatch(/0\.00050001 BTC.*93 sats.*2 min/)
  expect(rows.container.textContent).toMatch(/0\.0005 BTC.*8 sats.*5 sats.*Delivery estimate unavailable/)
  expect(result.current.output?.toExact()).toBe('0.00050001')
  expect(result.current.label).toBe('Estimated payout')
  rerender({ ...sell, recipient: 'valid destination', preview })
  expect(result.current.output?.toExact()).toBe('0.0005')
  rerender({ ...sell, alternative: preview, alternativeProvider: 'NEAR Intents' })
  expect(result.current.active).toBe(false)
  expect(result.current.routes).toBeTruthy()
})

it('drops Bitcoin, Lightning and stale previews when a host disables cross-chain swaps', () => {
  mockDirectRoutes = false
  function wrapper({ children }: { children: ReactNode }): ReactElement {
    return createElement(BitcoinNetworkContext.Provider, { value: ['Lightning', jest.fn()] }, children)
  }
  const { result } = renderHook(
    () => useBitcoinRoute({ ...sell, preview: CurrencyAmount.fromRawAmount(btc, '10000') }),
    { wrapper },
  )
  expect(result.current.active).toBe(false)
  expect(result.current.recipientField).toBeUndefined()
  expect(result.current.output).toBeNull()
  expect(mockDiscover).not.toHaveBeenCalled()
  expect(mockEstimate).not.toHaveBeenCalled()
})

it('keeps recovery for saved orders after a host disables new funding', () => {
  mockVault = true
  const { result, rerender } = renderHook(() => useBitcoinRoute(sell))
  act(() => result.current.manage?.())
  mockDirectRoutes = false
  rerender()
  expect(result.current.modal).toBeTruthy()
  expect(result.current.recovery).toBeTruthy()
  expect(result.current.active).toBe(false)
})
