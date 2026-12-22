import { getDefaultStore, type PrimitiveAtom } from 'jotai'

import { USDC_MAINNET, WETH_MAINNET } from '@cowprotocol/common-const'
import { OrderKind, PriceQuality } from '@cowprotocol/cow-sdk'
import { CurrencyAmount, Token } from '@cowprotocol/currency'

import { act, renderHook, waitFor } from '@testing-library/react'

import { useWaitAndSave } from './useWaitAndSave'
import { useWaitAndSaveUpdater } from './useWaitAndSaveUpdater'
import { useWaitOrder } from './useWaitOrder'

import { assertWaitSchedule } from '../assertWaitSchedule.utils'
import { fetchSchedule } from '../schedule.service'

let mockDeadline: number | undefined
jest.mock('modules/injectedWidget', () => ({ useInjectedWidgetDeadline: () => mockDeadline }))
jest.mock('cowSdk', () => ({
  solverRegistryEnvironment: () => 'prod',
  orderBookApi: { context: { baseUrls: { 1: 'https://api.cow.fi/mainnet', 10: 'https://optimism-mainnet.ophis.fi' } } },
}))
jest.mock('@cowprotocol/wallet', () => ({
  useWalletInfo: () => mockWallet,
  useWalletDetails: () => mockWallet,
  useIsSafeWallet: () => mockWallet.safe,
}))
jest.mock('common/hooks/useIsProviderNetworkDeprecated', () => ({ useIsProviderNetworkDeprecated: () => false }))
jest.mock('common/hooks/useIsProviderNetworkUnsupported', () => ({ useIsProviderNetworkUnsupported: () => false }))
jest.mock('modules/volumeFee', () => ({
  hostFeeKindAtom: jest.requireActual('jotai').atom(undefined),
  useVolumeFee: () => ({ volumeBps: 1, recipient: '0x858f0F5eE954846D47155F5203c04aF1819eCeF8' }),
}))
jest.mock('modules/trade', () => ({
  TradeType: { SWAP: 'SWAP' },
  useDerivedTradeState: () => mockTrade,
  useIsHooksTradeType: () => false,
  useIsWrapOrUnwrap: () => false,
}))
jest.mock('modules/appData', () => ({ useAppData: () => mockAppData }))
jest.mock('modules/tradeQuote', () => ({
  ...jest.requireActual('modules/tradeQuote'),
  useTradeQuote: () => mockQuote,
}))
jest.mock('../schedule.service', () => ({ ...jest.requireActual('../schedule.service'), fetchSchedule: jest.fn() }))

const now = Math.floor(Date.now() / 1000)
const mockWallet = {
  account: '0x1111111111111111111111111111111111111111',
  chainId: 10,
  safe: false,
  allowsOffchainSigning: true,
  isSmartContractWallet: false,
}
const weth = new Token(10, '0x4200000000000000000000000000000000000006', 18, 'WETH')
const usdc = new Token(10, '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85', 6, 'USDC')
const mockTrade = {
  tradeType: 'SWAP',
  inputCurrency: weth,
  outputCurrency: usdc,
  inputCurrencyAmount: CurrencyAmount.fromRawAmount(weth, '10000'),
  orderKind: OrderKind.SELL,
}
const mockAppData = { doc: { metadata: { ophisWaitAndSave: false } } }
const quoted = { ophisWaitAndSave: false }
const params = {
  amount: '10000',
  owner: mockWallet.account,
  receiver: mockWallet.account,
  kind: OrderKind.SELL,
  validFor: 1200,
}
const mockQuote = {
  localQuoteTimestamp: now,
  fetchParams: { priceQuality: PriceQuality.OPTIMAL },
  quote: {
    quoteResults: {
      tradeParameters: params,
      appDataInfo: { doc: { metadata: quoted } },
      orderTypedData: { domain: { chainId: 10 } },
      quoteResponse: {
        verified: false,
        protocolFeeBps: '0',
        expiration: new Date((now + 45) * 1000).toISOString(),
        quote: { sellToken: weth.address, buyToken: usdc.address, validTo: now + 1200 },
      },
    },
  },
}

it('rechecks the live batch at signing and fails closed on rollover, loss or network errors', async () => {
  const schedule = { hosted: true, nextBatch: 600, nextBatchValidTo: 960, intervalSeconds: 300 }
  jest
    .mocked(fetchSchedule)
    .mockResolvedValueOnce(schedule)
    .mockResolvedValueOnce(schedule)
    .mockResolvedValueOnce(null)
    .mockRejectedValueOnce(new Error('offline'))
  await expect(assertWaitSchedule(1, 600)).resolves.toBeUndefined()
  await expect(assertWaitSchedule(1, 300)).rejects.toThrow()
  await expect(assertWaitSchedule(1, 600)).rejects.toThrow()
  await expect(assertWaitSchedule(1, 600)).rejects.toThrow()
})

it('preserves the selection result and setter when the trade is unchanged', async () => {
  jest
    .mocked(fetchSchedule)
    .mockResolvedValue({ hosted: false, nextBatch: now + 150, nextBatchValidTo: now + 510, intervalSeconds: 300 })
  const { result, rerender } = renderHook(useWaitAndSave)
  await waitFor(() => expect(result.current.canSelect).toBe(true))
  const before = result.current
  rerender()
  expect(result.current).toBe(before)
  act(() => result.current.setEnabled(true))
  expect(result.current.enabled).toBe(true)
  expect(result.current.setEnabled).toBe(before.setEnabled)
  act(() => result.current.setEnabled(false))
})

it('requires a current final quote with matching intent and receiver, then drops the opt-in on a wallet change', async () => {
  jest
    .mocked(fetchSchedule)
    .mockResolvedValue({ hosted: false, nextBatch: now + 150, nextBatchValidTo: now + 510, intervalSeconds: 300 })
  const { result, rerender } = renderHook(() => {
    useWaitAndSaveUpdater()
    return { ...useWaitAndSave(), order: useWaitOrder() }
  })
  await waitFor(() => expect(result.current.canSelect).toBe(true))
  expect(result.current.order).toBeUndefined()
  act(() => result.current.setEnabled(true))
  expect(result.current.order).toBeNull()
  mockAppData.doc.metadata.ophisWaitAndSave = true
  rerender()
  expect(result.current.order).toBeNull()
  quoted.ophisWaitAndSave = true
  rerender()
  expect(result.current.order?.batch).toBe(now + 150)
  const reviewed = result.current.order
  rerender()
  expect(result.current.order).toBe(reviewed)
  mockQuote.fetchParams.priceQuality = PriceQuality.FAST
  rerender()
  expect(result.current.order).toBeNull()
  mockQuote.fetchParams.priceQuality = PriceQuality.OPTIMAL
  params.receiver = USDC_MAINNET.address
  rerender()
  expect(result.current.order).toBeNull()
  params.receiver = mockWallet.account
  mockQuote.quote.quoteResults.quoteResponse.protocolFeeBps = '2'
  rerender()
  expect(result.current.order).toBeNull()
  mockWallet.safe = true
  rerender()
  expect(result.current.enabled).toBe(false)
  expect(result.current.canSelect).toBe(false)
  mockWallet.safe = false
  rerender()
  expect(result.current.enabled).toBe(false)
  expect(result.current.order).toBeNull()
})

it('never waives a configured host fee on the Ophis orderbook', () => {
  const { hostFeeKindAtom } = jest.requireMock<{ hostFeeKindAtom: PrimitiveAtom<string | undefined> }>(
    'modules/volumeFee',
  )
  const store = getDefaultStore()
  store.set(hostFeeKindAtom, 'third-party')
  const { result, unmount } = renderHook(useWaitAndSave)
  expect(result.current.canSelect).toBe(false)
  unmount()
  store.set(hostFeeKindAtom, undefined)
})

it('excludes presigns, bridges and non-swap routes and requires a separate schedule on hosted chains', async () => {
  jest
    .mocked(fetchSchedule)
    .mockResolvedValue({ hosted: true, nextBatch: now + 150, nextBatchValidTo: now + 510, intervalSeconds: 300 })
  mockWallet.allowsOffchainSigning = false
  const { result, rerender } = renderHook(useWaitAndSave)
  expect(result.current.schedule).toBeNull()
  mockWallet.allowsOffchainSigning = true
  mockTrade.tradeType = 'YIELD'
  rerender()
  expect(result.current.schedule).toBeNull()
  mockTrade.tradeType = 'SWAP'
  mockTrade.outputCurrency = USDC_MAINNET
  rerender()
  expect(result.current.schedule).toBeNull()
  const { hostFeeKindAtom } = jest.requireMock<{ hostFeeKindAtom: PrimitiveAtom<string | undefined> }>(
    'modules/volumeFee',
  )
  act(() => getDefaultStore().set(hostFeeKindAtom, 'third-party'))
  mockTrade.inputCurrency = WETH_MAINNET
  mockWallet.chainId = 1
  rerender()
  await waitFor(() => expect(result.current.schedule?.hosted).toBe(true))
  expect(result.current.mode).toBe('cow')
  expect(result.current.canSelect).toBe(true)
  mockDeadline = 2
  rerender()
  expect(result.current.schedule).toBeNull()
  mockDeadline = undefined
  act(() => getDefaultStore().set(hostFeeKindAtom, undefined))
  expect(result.current.enabled).toBe(false)
  expect(fetchSchedule).toHaveBeenCalledWith('https://api.cow.fi/mainnet', 1, expect.anything())
})
