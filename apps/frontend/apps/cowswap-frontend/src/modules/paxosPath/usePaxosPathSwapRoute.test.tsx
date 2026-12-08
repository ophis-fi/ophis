import { useIsBridgingEnabled } from '@cowprotocol/common-hooks'
import { OrderKind } from '@cowprotocol/cow-sdk'
import { CurrencyAmount } from '@cowprotocol/currency'
import { AccountType } from '@cowprotocol/types'
import { useAccountType, useIsSmartContractWallet } from '@cowprotocol/wallet'

import { act, renderHook } from '@testing-library/react'
import { paxosPathBuyTokens } from 'entities/paxosPath'

import { type BridgeSelection } from 'modules/cctp'

import { type PaxosPathQuote } from './paxosPath.service'
import { usePaxosPathSwapRoute } from './usePaxosPathSwapRoute'
import { usePaxosPathTransfer } from './usePaxosPathTransfer'

let mockEnabled = true
let mockQuote: PaxosPathQuote | null = null
let mockAccount = '0x0000000000000000000000000000000000000001'
jest.mock('@cowprotocol/common-hooks', () => ({ useIsBridgingEnabled: jest.fn() }))
jest.mock('@cowprotocol/wallet', () => ({
  useWalletInfo: () => ({ account: mockAccount }),
  useIsSmartContractWallet: jest.fn(),
  useAccountType: jest.fn(),
}))
// The Circle module's public entry loads the whole trade widget. Only its two shared rules are needed here.
jest.mock('modules/cctp/useBtcCctpSwap', () => ({ useBtcCctpSwap: jest.fn() }))
jest.mock('modules/cctp/useCctpTransfer', () => ({ useCctpTransfer: jest.fn() }))
jest.mock('modules/cctp', () => {
  const { cctpBlockedReason, cctpWidgetParams } = jest.requireActual('modules/cctp/useCctpSwapRoute')
  return { bridgeBlockedReason: cctpBlockedReason, bridgeWidgetParams: cctpWidgetParams }
})
jest.mock('common/constants/featureFlags', () => ({
  CCTP_ENABLED: true,
  get PAXOS_PATH_ENABLED() {
    return mockEnabled
  },
}))
jest.mock('./usePaxosPathTransfer', () => ({
  usePaxosPathTransfer: jest.fn(() => ({ quote: mockQuote, transfer: null, busy: '' })),
}))

const owner = '0x0000000000000000000000000000000000000001'
const [usdgEthereum] = paxosPathBuyTokens({ sellChainId: 42161, buyChainId: 1 })
const [usdgArbitrum] = paxosPathBuyTokens({ sellChainId: 1, buyChainId: 42161 })
const [paxgEthereum] = paxosPathBuyTokens({ sellChainId: 8453, buyChainId: 1 })
const [paxgBase] = paxosPathBuyTokens({ sellChainId: 1, buyChainId: 8453 })
const selection: BridgeSelection = {
  enabled: true,
  input: usdgEthereum,
  output: usdgArbitrum,
  amount: null,
  recipient: null,
  recipientAddress: null,
  orderKind: OrderKind.SELL,
}
const route = (changes: Partial<BridgeSelection> = {}): ReturnType<typeof usePaxosPathSwapRoute> =>
  renderHook(() => usePaxosPathSwapRoute({ ...selection, ...changes })).result.current

beforeEach(() => {
  mockAccount = '0x0000000000000000000000000000000000000001'
  mockEnabled = true
  mockQuote = null
  jest.mocked(usePaxosPathTransfer).mockClear()
  jest.mocked(useIsBridgingEnabled).mockReturnValue(true)
  jest.mocked(useIsSmartContractWallet).mockReturnValue(false)
  jest.mocked(useAccountType).mockReturnValue(AccountType.EOA)
})

it('takes over the swap box only for a Paxos pair that is sold, with the feature on', () => {
  expect(route()).toMatchObject({ active: true, asset: 'USDG', blocked: null, output: null })
  expect(route().params).toMatchObject({ disableQuotePolling: true, disableTokenSwitch: true, hideTradeWarnings: true })
  expect(route({ input: paxgBase, output: paxgEthereum })).toMatchObject({ active: true, asset: 'PAXG' })
  const inactive: Partial<BridgeSelection>[] = [
    { orderKind: OrderKind.BUY },
    { enabled: false },
    { output: paxgEthereum },
    { input: usdgArbitrum, output: usdgArbitrum },
    { input: null },
  ]
  for (const changes of inactive) {
    expect(route(changes)).toMatchObject({ active: false, asset: undefined, params: {} })
  }
  jest.mocked(useIsBridgingEnabled).mockReturnValue(false)
  expect(route().active).toBe(false)
  jest.mocked(useIsBridgingEnabled).mockReturnValue(true)
  mockEnabled = false
  expect(route()).toMatchObject({ active: false, asset: undefined, params: {} })
})

it.each([undefined, AccountType.EIP7702EOA, AccountType.SMART_CONTRACT])(
  'leaves the pair to generic routing for an unresolved or code-bearing account (%s)',
  (accountType) => {
    jest.mocked(useAccountType).mockReturnValue(accountType)
    expect(route()).toMatchObject({ active: false, asset: 'USDG', blocked: expect.any(String), params: {} })
  },
)

it('never bridges to a recipient other than the connected wallet', () => {
  const other = '0x0000000000000000000000000000000000000002'
  expect(route({ recipient: other, recipientAddress: other })).toMatchObject({
    active: false,
    blocked: expect.stringContaining('connected wallet'),
  })
  expect(route({ recipient: owner, recipientAddress: owner }).active).toBe(true)
})

it('shows what arrives after the Paxos fee, in the destination token decimals', () => {
  const quote: PaxosPathQuote = {
    asset: 'PAXG',
    source: 8453,
    destination: 1,
    owner,
    amount: '1500000',
    fee: '25',
    quotedAt: 1,
  }
  mockQuote = quote
  const paxg = route({ input: paxgBase, output: paxgEthereum })
  expect(paxg.output?.equalTo(CurrencyAmount.fromRawAmount(paxgEthereum, '1499975000000000000'))).toBe(true)
  expect(paxg.output?.toExact()).toBe('1.499975')
  // A quote for another pair or asset is never shown against this one.
  expect(route().output).toBeNull()
  mockQuote = { ...quote, asset: 'USDG', source: 1, destination: 42161, amount: '3980000', fee: '20000' }
  expect(route().output?.toExact()).toBe('3.96')
  expect(route({ orderKind: OrderKind.BUY }).output).toBeNull()
})

it('ties the reviewed fee to the exact selection and wallet', () => {
  const keys = (changes: Partial<BridgeSelection> = {}): unknown => {
    jest.mocked(usePaxosPathTransfer).mockClear()
    route(changes)
    return jest.mocked(usePaxosPathTransfer).mock.calls[0]?.[0]
  }
  const base = keys()
  expect(keys()).toBe(base)
  expect(keys({ amount: CurrencyAmount.fromRawAmount(usdgEthereum, '3980000') })).not.toBe(base)
  expect(keys({ output: paxgEthereum })).not.toBe(base)
  jest.mocked(useAccountType).mockReturnValue(AccountType.SMART_CONTRACT)
  expect(keys()).not.toBe(base)
})

it('hands a declined selection back to the other routes until the selection changes', () => {
  const { result, rerender } = renderHook(
    (changes: Partial<BridgeSelection>) => usePaxosPathSwapRoute({ ...selection, ...changes }),
    { initialProps: {} },
  )
  expect(result.current.active).toBe(true)
  act(() => result.current.decline())
  expect(result.current).toMatchObject({ active: false, asset: 'USDG', params: {} })
  rerender({})
  expect(result.current.active).toBe(false)
  // Another account is the same selection.
  mockAccount = '0x0000000000000000000000000000000000000002'
  rerender({})
  expect(result.current.active).toBe(false)
  rerender({ amount: CurrencyAmount.fromRawAmount(usdgEthereum, '3980000') })
  expect(result.current.active).toBe(true)
  // The decline ended with that change: back to the first selection, the bridge is offered again.
  rerender({})
  expect(result.current.active).toBe(true)
})
