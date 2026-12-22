import { AdditionalTargetChainId, OrderKind } from '@cowprotocol/cow-sdk'
import { CurrencyAmount, Token } from '@cowprotocol/currency'

import { act, renderHook } from '@testing-library/react'
import { TENET_NETWORKS, tenetBuyTokens, tenetNetwork, deployment, SOLANA_USDT } from 'entities/tenet'
import { UnknownRpcError } from 'viem'

import { saveJob, type Job } from './tenetState'
import { review, submit } from './tenetWallet.service'
import { useTenetJournal } from './useTenetJournal'
import { useTenetRoute } from './useTenetRoute'

let mockAccount = '0x1111111111111111111111111111111111111111'
let mockEnabled = true
let mockEmbedded = false
jest.mock('entities/solana', () => ({ OPHIS_SOLANA_CONFIG: { chain: 'solana:mainnet' } }))
jest.mock('entities/cctp', () => ({ useIsCctpEnabled: () => !mockEmbedded }))
jest.mock('common/constants/featureFlags', () => ({
  get TENET_ENABLED() {
    return mockEnabled
  },
}))
jest.mock('@cowprotocol/common-utils', () => ({
  ...jest.requireActual('@cowprotocol/common-utils'),
  isIframe: () => mockEmbedded,
}))
jest.mock('@cowprotocol/common-hooks', () => ({ useIsBridgingEnabled: () => true }))
jest.mock('@cowprotocol/wallet', () => ({
  useWalletInfo: () => ({ account: mockAccount }),
  useAccountType: () => 1,
  useIsSmartContractWallet: () => false,
}))
jest.mock('modules/tradeQuote', () => ({ useQuoteParams: jest.fn() }))
jest.mock('modules/cctp', () => ({
  useBridgeWallet: jest.fn().mockReturnValue({}),
  bridgeBlockedReason: (_smart: boolean, _type: number, recipient?: string) => (recipient ? 'Custom recipient' : null),
  bridgeWidgetParams: (_active: boolean, busy: string) => ({ inputsDisabled: !!busy }),
}))
jest.mock('./useTenetJournal', () => ({ useTenetJournal: jest.fn().mockReturnValue({ saved: null, tracking: {} }) }))
jest.mock('./tenetState', () => ({ saveJob: jest.fn(), locked: (_: unknown, run: () => Promise<void>) => run() }))
jest.mock('./tenetSwap.service', () => ({ quoteSwap: jest.fn() }))
jest.mock('./tenetClient.service', () => ({
  walletRpc: jest.fn(),
  delivery: jest.fn().mockResolvedValue({ received: 1000n, nativeFee: 20000000000000n }),
}))
jest.mock('./tenetWallet.service', () => ({
  ...jest.requireActual('./tenetWallet.service'),
  review: jest.fn(),
  submit: jest.fn(),
}))

const [arb, polygon] = TENET_NETWORKS
const input = new Token(42161, arb.USDT0.token, 6)
const output = new Token(137, polygon.USDT0.token, 6)
const selection = {
  input,
  output,
  enabled: true,
  recipient: null,
  recipientAddress: null,
  orderKind: OrderKind.SELL,
  amount: CurrencyAmount.fromRawAmount(input, '1000'),
}

const owner = '0x1111111111111111111111111111111111111111'
beforeEach(() => {
  jest.clearAllMocks()
  mockAccount = owner
  mockEnabled = true
  mockEmbedded = false
  jest.mocked(useTenetJournal).mockReturnValue({
    saved: null,
    storageError: false,
    tracking: { setManual: jest.fn(), setDestination: jest.fn() },
  })
  jest.mocked(review).mockImplementation(async (job) => ({ job, fee: 2n, base: 2n, time: Date.now(), gas: 1n }))
})

it('explains a rejected wallet approval and requires a fresh review', async () => {
  const { result } = renderHook(() => useTenetRoute(selection))
  await act(() => result.current.load())
  jest.mocked(submit).mockRejectedValueOnce(Object.assign(new Error('RPC error'), { code: 4001 }))
  await act(() => result.current.sign())
  expect(result.current.error).toBe('Request declined in your wallet.')
  expect(result.current.quote).toBeUndefined()
  expect(result.current.busy).toBeFalsy()
})

it.each([
  [Object.assign(new Error('Insufficient gas funds'), { code: -32000 }), 'Insufficient gas funds'],
  [new UnknownRpcError(new Error('undefined: Insufficient gas funds')), 'Insufficient gas funds'],
  [new UnknownRpcError(new Error('undefined: User rejected the request')), 'Request declined in your wallet.'],
])('distinguishes an RPC error from an iframe wallet rejection (%s)', async (error, expected) => {
  const { result } = renderHook(() => useTenetRoute(selection))
  await act(() => result.current.load())
  jest.mocked(submit).mockRejectedValueOnce(error)
  await act(() => result.current.sign())
  expect(result.current.error).toBe(expected)
  expect(result.current.quote).toBeUndefined()
  expect(result.current.busy).toBeFalsy()
})

it('previews delivery before connecting or preparing an approval', async () => {
  mockAccount = ''
  const { result } = renderHook(() => useTenetRoute(selection))
  expect(await result.current.preview()).toEqual({ received: 1000n, fee: '0.00002 ETH' })
  expect(review).not.toHaveBeenCalled()
  expect(submit).not.toHaveBeenCalled()
  expect(result.current.quote).toBeUndefined()
})

it('leaves provider routes active when TENET is disabled', async () => {
  mockEnabled = false
  const { result } = renderHook(() => useTenetRoute(selection))
  expect(result.current.active).toBe(false)
  await act(() => result.current.load())
  expect(review).not.toHaveBeenCalled()
})

it('resumes a settled swap without a form pair only on an eligible swap page for its owner', async () => {
  const saved: Job = {
    source: 42161,
    destination: 137,
    asset: 'USDT0',
    amount: '1000',
    owner,
    drop: '0',
    swap: { uid: '0x' + '31'.repeat(56), sell: arb.XAUT0.token, sellAmount: '2', minimum: '1000' },
  }
  jest.mocked(useTenetJournal).mockReturnValue({
    saved,
    storageError: false,
    tracking: { status: { text: 'Settled', amount: 1250n }, setManual: jest.fn(), setDestination: jest.fn() },
  })
  const { result, rerender } = renderHook(() =>
    useTenetRoute({ ...selection, input: null, output: null, enabled: false, recipient: arb.XAUT0.token }),
  )
  expect(result.current.active).toBe(false)
  expect(result.current.canResume).toBe(true)
  await act(() => result.current.load())
  expect(review).toHaveBeenCalledWith({ ...saved, amount: '1250' })
  mockEmbedded = true
  rerender()
  expect(result.current.canResume).toBe(false)
  expect(result.current.quote).toBeUndefined()
  mockEmbedded = false
  mockAccount = '0x2222222222222222222222222222222222222222'
  rerender()
  expect(result.current.canResume).toBe(false)
  await act(() => result.current.load())
  expect(review).toHaveBeenCalledTimes(1)
  expect(submit).not.toHaveBeenCalled()
})

it.each([
  { transfer: true, done: false, amount: undefined, clear: false },
  { transfer: false, done: false, amount: undefined, clear: false },
  { transfer: true, done: false, amount: 1250n, clear: false },
  { transfer: true, done: true, amount: undefined, clear: true },
  { transfer: false, done: false, amount: 1250n, clear: true },
])(
  'only clears a verified terminal job or an explicitly retained swap fill (transfer $transfer, done $done, amount $amount)',
  async ({ transfer, done, amount, clear }) => {
    const saved: Job = {
      source: 42161,
      destination: 137,
      asset: 'USDT0',
      amount: '1000',
      owner,
      drop: '0',
      swap: { uid: '0x' + '31'.repeat(56), sell: arb.XAUT0.token, sellAmount: '2', minimum: '1000' },
      transfer: transfer ? { fee: '7', nonce: 1 } : undefined,
    }
    jest.mocked(useTenetJournal).mockReturnValue({
      saved,
      storageError: false,
      tracking: { status: { text: 'Checking', done, amount }, setManual: jest.fn(), setDestination: jest.fn() },
    })
    const { result } = renderHook(() => useTenetRoute(selection))
    await act(() => result.current.finish())
    if (clear) expect(saveJob).toHaveBeenCalledWith(null)
    else expect(saveJob).not.toHaveBeenCalled()
  },
)

it('blocks a custom recipient for new transfers', async () => {
  const { result } = renderHook(() => useTenetRoute({ ...selection, recipient: arb.XAUT0.token }))
  expect(result.current.active).toBe(false)
  await act(() => result.current.load())
  expect(review).not.toHaveBeenCalled()
})

it('keeps the first action busy and discards its error after switching accounts', async () => {
  let rejectReview!: (error: Error) => void
  jest.mocked(review).mockReturnValueOnce(
    new Promise((_, reject) => {
      rejectReview = reject
    }),
  )
  const { result, rerender } = renderHook(() => useTenetRoute(selection))
  let pending!: Promise<void>
  act(() => {
    pending = result.current.load()
  })
  await act(() => result.current.load())
  expect(review).toHaveBeenCalledTimes(1)
  expect(result.current.busy).toBeTruthy()
  mockAccount = '0x2222222222222222222222222222222222222222'
  rerender()
  await act(async () => {
    rejectReview(new Error('Outdated feedback'))
    await pending
  })
  expect(result.current.busy).toBe('')
  expect(result.current.error).toBe('')
  expect(result.current.quote).toBeUndefined()
})

it('invalidates reviewed fees on gas and account changes and hands back provider choice', async () => {
  const { result, rerender } = renderHook(() => useTenetRoute(selection))
  expect(result.current.active).toBe(true)
  await act(() => result.current.load())
  expect(result.current.output?.quotient.toString()).toBe('1000')
  const reviewed = result.current
  rerender()
  expect(result.current).toBe(reviewed)
  const stale = result.current.sign
  act(() => result.current.setDrop('0.01'))
  expect(result.current.quote).toBeUndefined()
  await act(() => stale())
  expect(submit).not.toHaveBeenCalled()
  await act(() => result.current.load())
  expect(result.current.quote?.job.drop).toBe('10000000000000000')
  mockAccount = '0x2222222222222222222222222222222222222222'
  rerender()
  expect(result.current.quote).toBeUndefined()
  act(() => result.current.decline())
  expect(result.current.active).toBe(false)
})

it.each([1, 42161] as const)('uses connected-wallet delivery only for the exact USDT pair on %s', (chainId) => {
  const address = deployment(tenetNetwork(chainId), 'USDT0').token
  const buyChainId = AdditionalTargetChainId.SOLANA
  const [sol] = tenetBuyTokens({ sellChainId: chainId, buyChainId, sellTokenAddress: address })
  expect(sol.address).toBe(SOLANA_USDT)
  const pair = { ...selection, input: new Token(chainId, address, 6), output: sol, amount: null }
  const { result } = renderHook(() => useTenetRoute(pair))
  expect(result.current.mesh).toBe(chainId)
  act(() => result.current.onBusy(true))
  expect(result.current.params.inputsDisabled).toBe(true)
  act(() => result.current.onBusy(false))
  expect(result.current.params.inputsDisabled).toBe(false)
  act(() => result.current.decline())
  expect(result.current.active).toBe(false)
  expect(renderHook(() => useTenetRoute({ ...pair, recipient: owner })).result.current.mesh).toBeUndefined()
  const fake = { ...pair, input: new Token(chainId, owner, 6) }
  expect(renderHook(() => useTenetRoute(fake)).result.current.mesh).toBeUndefined()
})
