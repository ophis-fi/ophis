import { OrderKind } from '@cowprotocol/cow-sdk'
import { CurrencyAmount, Token } from '@cowprotocol/currency'

import { act, renderHook } from '@testing-library/react'
import { TENET_NETWORKS } from 'entities/tenet'

import { review, submit } from './tenetWallet.service'
import { useTenetRoute } from './useTenetRoute'

let mockAccount = '0x1111111111111111111111111111111111111111'
jest.mock('common/constants/featureFlags', () => ({ TENET_ENABLED: true }))
jest.mock('@cowprotocol/common-hooks', () => ({ useIsBridgingEnabled: () => true }))
jest.mock('@cowprotocol/wallet', () => ({
  useWalletInfo: () => ({ account: mockAccount }),
  useAccountType: () => 1,
  useIsSmartContractWallet: () => false,
}))
jest.mock('modules/tradeQuote', () => ({ useQuoteParams: jest.fn() }))
jest.mock('modules/cctp', () => ({
  useBridgeWallet: jest.fn().mockReturnValue({}),
  bridgeBlockedReason: () => null,
  bridgeWidgetParams: () => ({}),
}))
jest.mock('./useTenetJournal', () => ({ useTenetJournal: jest.fn().mockReturnValue({ saved: null, tracking: {} }) }))
jest.mock('./tenetState', () => ({ locked: (_: unknown, run: () => Promise<void>) => run() }))
jest.mock('./tenetSwap.service', () => ({ quoteSwap: jest.fn() }))
jest.mock('./tenetWallet.service', () => ({ review: jest.fn(), submit: jest.fn() }))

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

it('invalidates reviewed fees on gas and account changes and hands back provider choice', async () => {
  jest.mocked(review).mockImplementation(async (job) => ({ job, fee: 2n, base: 2n, time: Date.now(), gas: 1n }))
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
