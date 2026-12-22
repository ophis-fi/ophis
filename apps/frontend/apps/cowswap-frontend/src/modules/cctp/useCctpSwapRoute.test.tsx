import { ARC_CHAIN_ID, ARC_USDC, USDC_BASE, USDC_POLYGON } from '@cowprotocol/common-const'
import { useIsBridgingEnabled } from '@cowprotocol/common-hooks'
import { OrderKind } from '@cowprotocol/cow-sdk'
import { CurrencyAmount, Token } from '@cowprotocol/currency'
import { AccountType } from '@cowprotocol/types'
import { useAccountType, useIsSmartContractWallet } from '@cowprotocol/wallet'

import { act, renderHook, waitFor } from '@testing-library/react'
import { cctpBuyTokens, WBTC_ETHEREUM } from 'entities/cctp'

import { bridgeCode } from 'common/utils/bridgeWallet'

import { type BtcSwapPending } from './btcSwapState'
import { type CctpQuote, type CctpTransfer } from './cctp.service'
import { useCctpSwapRoute } from './useCctpSwapRoute'

let mockChainId: number | undefined
jest.mock('common/utils/bridgeWallet', () => ({ bridgeCode: jest.fn() }))
jest.mock('@cowprotocol/common-hooks', () => ({ useIsBridgingEnabled: jest.fn(() => true) }))
jest.mock('@cowprotocol/wallet', () => ({
  useWalletInfo: () => ({ chainId: mockChainId, account: '0x0000000000000000000000000000000000000001' }),
  useIsSmartContractWallet: jest.fn(() => false),
  useAccountType: jest.fn(),
}))
jest.mock('common/constants/featureFlags', () => ({ CCTP_ENABLED: true }))
jest.mock('./useBtcCctpSwap', () => ({
  useBtcCctpSwap: () => ({ pending: mockPending, quote: null }),
}))
jest.mock('./useCctpTransfer', () => ({
  useCctpTransfer: () => ({ quote: mockQuote, transfer: mockTransfer, busy: '' }),
}))

let mockQuote: CctpQuote | null = null
let mockPending: BtcSwapPending | null = null

const mockTransfer: CctpTransfer = {
  source: 1,
  destination: 5042,
  owner: '0x0000000000000000000000000000000000000001',
  amount: '1000000',
  maxFee: '0',
  quotedAt: 1000,
}
const input = cctpBuyTokens({ sellChainId: ARC_CHAIN_ID, buyChainId: 1 }).find((token) => token.symbol === 'USDC')
const output = cctpBuyTokens({ sellChainId: 1, buyChainId: ARC_CHAIN_ID }).find((token) => token.symbol === 'USDC')
const params = {
  enabled: true,
  input,
  output,
  amount: null,
  recipient: null,
  recipientAddress: null,
  orderKind: OrderKind.SELL,
}

beforeEach(() => {
  mockQuote = null
  mockPending = null
  mockChainId = undefined
  jest.mocked(useIsBridgingEnabled).mockReturnValue(true)
  jest.mocked(useIsSmartContractWallet).mockReturnValue(false)
  jest.mocked(useAccountType).mockReturnValue(AccountType.EOA)
})

it('recovers a failed wallet lookup for the selected source and never overrides a smart account', async () => {
  if (!input) throw new Error('Missing USDC')
  mockChainId = input.chainId
  jest.mocked(useAccountType).mockReturnValue(undefined)
  jest.mocked(bridgeCode).mockResolvedValueOnce('0x')
  const { result, rerender } = renderHook(() => useCctpSwapRoute(params))
  expect(result.current.active).toBe(false)
  await waitFor(() => expect(result.current.active).toBe(true))
  expect(bridgeCode).toHaveBeenCalledWith(expect.anything(), input.chainId, mockTransfer.owner)
  mockChainId = 42161
  rerender()
  expect(result.current.active).toBe(false)
  mockChainId = input.chainId
  jest.mocked(useIsSmartContractWallet).mockReturnValue(true)
  rerender()
  expect(result.current.active).toBe(false)
})

it.each([undefined, AccountType.EIP7702EOA, AccountType.SMART_CONTRACT])(
  'keeps generic routing for unresolved or code-bearing accounts (%s)',
  (accountType) => {
    jest.mocked(useAccountType).mockReturnValue(accountType)
    const { result } = renderHook(() => useCctpSwapRoute(params))
    expect(result.current.active).toBe(false)
    expect(result.current.blocked).toBeTruthy()
    expect(result.current.params).toEqual({})
    expect(result.current.flow.quote).toBeNull()
  },
)

it('activates only a selected CCTP route and keeps unrelated swaps usable while recovery remains available', () => {
  const { result, rerender } = renderHook(({ output }) => useCctpSwapRoute({ ...params, output }), {
    initialProps: { output },
  })
  expect(result.current.active).toBe(true)
  expect(result.current.params.disableQuotePolling).toBe(true)
  expect(result.current.params.disableTokenSwitch).toBe(true)
  rerender({ output: input })
  expect(result.current.active).toBe(false)
  expect(result.current.params).toEqual({})
  expect(result.current.flow.transfer).toBe(mockTransfer)
})

it.each(['smart wallet', 'custom recipient'])('keeps generic provider quoting available for a %s', (constraint) => {
  jest.mocked(useIsSmartContractWallet).mockReturnValue(constraint === 'smart wallet')
  const recipient = constraint === 'custom recipient' ? '0x0000000000000000000000000000000000000002' : null
  const { result } = renderHook(() => useCctpSwapRoute({ ...params, recipient }))
  expect(result.current.asset).toBe('USDC')
  expect(result.current.blocked).toBeTruthy()
  expect(result.current.active).toBe(false)
  expect(result.current.params).toEqual({})
  expect(result.current.flow.quote).toBeNull()
})

it('honors the widget bridge kill switch without hiding transfer recovery', () => {
  const { result, rerender } = renderHook(() => useCctpSwapRoute(params))
  expect(result.current.active).toBe(true)
  jest.mocked(useIsBridgingEnabled).mockReturnValue(false)
  rerender()
  expect(result.current.active).toBe(false)
  expect(result.current.asset).toBeUndefined()
  expect(result.current.params).toEqual({})
  expect(result.current.flow.transfer).toBe(mockTransfer)
})

it('requires the normal swap screen to opt in, keeping hooks execution on the generic trade path', () => {
  const { result } = renderHook(() => useCctpSwapRoute({ ...params, enabled: false }))
  expect(result.current.asset).toBeUndefined()
  expect(result.current.active).toBe(false)
  expect(result.current.params).toEqual({})
  expect(result.current.flow.quote).toBeNull()
  expect(result.current.flow.transfer).toBe(mockTransfer)
})

it.each([OrderKind.SELL, OrderKind.BUY])(
  'keeps a bound recovered BTC bridge quote usable on an unrelated %s pair',
  (orderKind) => {
    mockPending = {
      type: 'wbtcToArc',
      owner: mockTransfer.owner,
      orderUid: `0x${'ab'.repeat(56)}`,
      sellAmount: '1000000',
      minimumBuyAmount: '990000',
      validTo: 1000,
    }
    mockQuote = { ...mockTransfer, asset: 'cirBTC', swapOrderUid: mockPending.orderUid }
    const { result, rerender } = renderHook(() => useCctpSwapRoute({ ...params, output: input, orderKind }))
    expect(result.current.active).toBe(false)
    expect(result.current.flow.quote).toBe(mockQuote)
    expect(result.current.output).toBeNull()
    jest.mocked(useIsBridgingEnabled).mockReturnValue(false)
    rerender()
    expect(result.current.btc.pending).toBe(mockPending)
    expect(result.current.canBridge).toBe(false)
    expect(result.current.flow.quote).toBeNull()
    jest.mocked(useIsBridgingEnabled).mockReturnValue(true)
    mockQuote = { ...mockQuote, owner: '0x0000000000000000000000000000000000000002' }
    rerender()
    expect(result.current.flow.quote).toBeNull()
    mockQuote = { ...mockQuote, owner: mockTransfer.owner, swapOrderUid: `0x${'cd'.repeat(56)}` }
    rerender()
    expect(result.current.flow.quote).toBeNull()
  },
)

it('does not show recovered cirBTC raw units as another active CCTP pair output', () => {
  mockPending = {
    type: 'wbtcToArc',
    owner: mockTransfer.owner,
    orderUid: `0x${'ab'.repeat(56)}`,
    sellAmount: '1000000',
    minimumBuyAmount: '990000',
    validTo: 1000,
  }
  mockQuote = { ...mockTransfer, asset: 'cirBTC', swapOrderUid: mockPending.orderUid }
  const { result } = renderHook(() => useCctpSwapRoute(params))
  expect(result.current.active).toBe(true)
  expect(result.current.flow.quote).toBe(mockQuote)
  expect(result.current.output).toBeNull()
})

it('leaves exact-buy quoting to the generic flow and restores the BTC route when the sell amount is edited', () => {
  const wbtc = new Token(1, WBTC_ETHEREUM, 8, 'WBTC')
  const cirbtc = cctpBuyTokens({ sellChainId: 1, buyChainId: ARC_CHAIN_ID }).find((token) => token.symbol === 'cirBTC')
  const { result, rerender } = renderHook(
    ({ orderKind, fixedDeadline }) =>
      useCctpSwapRoute({
        ...params,
        fixedDeadline,
        input: wbtc,
        output: cirbtc,
        amount: CurrencyAmount.fromRawAmount(wbtc, '1000000'),
        orderKind,
      }),
    { initialProps: { orderKind: OrderKind.BUY, fixedDeadline: false } },
  )
  expect(result.current.active).toBe(false)
  expect(result.current.conversion).toBe(false)
  expect(result.current.params).toEqual({})
  rerender({ orderKind: OrderKind.SELL, fixedDeadline: true })
  expect(result.current.conversion).toBe(false)
  rerender({ orderKind: OrderKind.SELL, fixedDeadline: false })
  expect(result.current.active).toBe(true)
  expect(result.current.conversion).toBe(true)
})

it('keeps Circle selectable on Base and offers the wallet-funded bridges on Polygon', () => {
  const { result, rerender } = renderHook(
    ({ output, enabled }) => useCctpSwapRoute({ ...params, input: ARC_USDC, output, enabled }),
    {
      initialProps: { output: USDC_BASE, enabled: true },
    },
  )
  expect(result.current.circle).toBe(true)
  expect(result.current.outbound?.provider).toBe('Circle')
  const initial = result.current.outbound
  rerender({ output: USDC_BASE, enabled: true })
  expect(result.current.outbound).toBe(initial)
  rerender({ output: USDC_POLYGON, enabled: true })
  expect(result.current.outbound).not.toBe(initial)
  expect(result.current.circle).toBe(false)
  expect(result.current.outbound?.provider).toBe('Across')
  expect(result.current.active).toBe(true)
  act(() => result.current.outbound?.choose('Relay'))
  expect(result.current.outbound?.provider).toBe('Relay')
  rerender({ output: USDC_POLYGON, enabled: false })
  expect(result.current.outbound).toBeUndefined()
  expect(result.current.active).toBe(false)
})
