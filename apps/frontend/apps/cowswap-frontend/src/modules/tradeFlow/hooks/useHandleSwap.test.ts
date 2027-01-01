import { HYPEREVM_CHAIN_ID, HYPEREVM_USDC, HYPEREVM_USDT0, NATIVE_CURRENCY_ADDRESS } from '@cowprotocol/common-const'
import { AdditionalTargetChainId } from '@cowprotocol/cow-sdk'
import { CurrencyAmount, Percent, Token } from '@cowprotocol/currency'

import { renderHook } from '@testing-library/react'

import { useGetAmountToSignApprove } from 'modules/erc20Approve'
import { ethFlow } from 'modules/ethFlow'
import { callWidgetHook } from 'modules/injectedWidget'
import { useAmountsToSignFromQuote, useSwapFundingAmount, useTradePriceImpact } from 'modules/trade'
import { isQuoteExpired } from 'modules/tradeQuote'

import { useNeedsApproval } from 'common/hooks/useNeedsApproval'

import { useHandleSwap } from './useHandleSwap'
import { useSafeBundleFlowContext } from './useSafeBundleFlowContext'
import { useTradeFlowContext } from './useTradeFlowContext'
import { useTradeFlowType } from './useTradeFlowType'

import { LinguiWrapper } from '../../../../LinguiJestProvider'
import { safeBundleApprovalFlow, safeBundleEthFlow } from '../services/safeBundleFlow'
import { swapFlow } from '../services/swapFlow'
import { FlowType, SafeBundleFlowContext, TradeFlowContext } from '../types/TradeFlowContext'

jest.mock('modules/erc20Approve', () => ({ useGetAmountToSignApprove: jest.fn() }))
jest.mock('modules/injectedWidget', () => ({ callWidgetHook: jest.fn(), buildTradeWidgetHookPayload: jest.fn() }))
jest.mock('modules/trade', () => ({
  logTradeFlow: jest.fn(),
  useTradeFlowAnalytics: () => ({}),
  useAmountsToSignFromQuote: jest.fn(),
  useSwapFundingAmount: jest.fn(),
  useTradePriceImpact: jest.fn(),
}))
jest.mock('modules/tradeQuote', () => ({ isQuoteExpired: jest.fn() }))
jest.mock('modules/ethFlow', () => ({ useEthFlowContext: () => ({}), ethFlow: jest.fn() }))
jest.mock('common/hooks/useNeedsApproval', () => ({ useNeedsApproval: jest.fn() }))
const mockConfirmUnknown = jest.fn()
jest.mock('common/hooks/useConfirmationRequest', () => ({ useConfirmationRequest: () => mockConfirmUnknown }))
jest.mock('common/hooks/useConfirmPriceImpactWithoutFee', () => ({
  useConfirmPriceImpactWithoutFee: () => ({ confirmPriceImpactWithoutFee: jest.fn() }),
}))
jest.mock('./useTradeFlowType', () => ({ useTradeFlowType: jest.fn() }))
jest.mock('./useTradeFlowContext', () => ({ useTradeFlowContext: jest.fn() }))
jest.mock('./useSafeBundleFlowContext', () => ({ useSafeBundleFlowContext: jest.fn() }))
jest.mock('../services/safeBundleFlow', () => ({ safeBundleApprovalFlow: jest.fn(), safeBundleEthFlow: jest.fn() }))
jest.mock('../services/swapFlow', () => ({ swapFlow: jest.fn() }))

const token = new Token(1, '0x1234567890123456789012345678901234567890', 6, 'TEST')
const cap = CurrencyAmount.fromRawAmount(token, '10000000')
const required = CurrencyAmount.fromRawAmount(token, '11000000')
const onError = jest.fn()
const actions = {
  onUserInput: jest.fn(),
  onChangeRecipient: jest.fn(),
  onCurrencySelection: jest.fn(),
  onSwitchTokens: jest.fn(),
}

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(useTradePriceImpact).mockReturnValue({ loading: false, priceImpact: new Percent(1, 100) })
  mockConfirmUnknown.mockResolvedValue(false)
  jest.mocked(isQuoteExpired).mockReturnValue(false)
  jest.mocked(useSwapFundingAmount).mockReturnValue(required)
  jest.mocked(useGetAmountToSignApprove).mockReturnValue(cap)
  jest
    .mocked(useAmountsToSignFromQuote)
    .mockReturnValue({ maximumSendSellAmount: required, minimumReceiveBuyAmount: cap })
  jest.mocked(useNeedsApproval).mockReturnValue(true)
  jest.mocked(callWidgetHook).mockResolvedValue(true)
  jest
    .mocked(useSafeBundleFlowContext)
    .mockReturnValue({ amountToApprove: cap, needsApproval: true } as SafeBundleFlowContext)
  jest.mocked(useTradeFlowContext).mockReturnValue({
    context: { inputAmount: required, outputAmount: cap },
    tradeConfirmActions: { onError },
    swapFlowAnalyticsContext: {},
    orderParams: { buyToken: token, sellToken: token },
    tradeQuoteState: { bridgeQuote: null },
  } as unknown as TradeFlowContext)
})

it.each([FlowType.REGULAR, FlowType.EOA_ETH_FLOW, FlowType.SAFE_BUNDLE_APPROVAL, FlowType.SAFE_BUNDLE_ETH])(
  'blocks a stale receiver-account quote before the %s signing path',
  async (flow) => {
    jest.mocked(useTradeFlowType).mockReturnValue(flow)
    jest.mocked(useTradeFlowContext).mockReturnValue({
      context: { inputAmount: required, outputAmount: cap },
      tradeConfirmActions: { onError },
      orderParams: {
        sellToken: token,
        buyToken: { chainId: AdditionalTargetChainId.SOLANA, address: 'So11111111111111111111111111111111111111112' },
        recipient: 'So11111111111111111111111111111111111111112',
        recipientAddressOrName: 'So11111111111111111111111111111111111111112',
      },
      tradeQuote: { quoteResults: { tradeParameters: { sellToken: token.address } } },
      tradeQuoteState: {
        bridgeQuote: {
          providerInfo: { type: 'ReceiverAccountBridgeProvider' },
          tradeParameters: {
            sellTokenChainId: 1,
            buyTokenChainId: AdditionalTargetChainId.SOLANA,
            buyTokenAddress: 'So11111111111111111111111111111111111111112',
            receiver: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
          },
        },
      },
    } as unknown as TradeFlowContext)
    const { result } = renderHook(() => useHandleSwap({ deadline: 30 }, actions), { wrapper: LinguiWrapper })

    expect(result.current.contextIsReady).toBe(false)
    expect(await result.current.callback()).toBeUndefined()
    expect(onError).not.toHaveBeenCalled()
    expect(callWidgetHook).not.toHaveBeenCalled()
    expect(swapFlow).not.toHaveBeenCalled()
    expect(ethFlow).not.toHaveBeenCalled()
    expect(safeBundleApprovalFlow).not.toHaveBeenCalled()
    expect(safeBundleEthFlow).not.toHaveBeenCalled()
  },
)

it.each([FlowType.REGULAR, FlowType.SAFE_BUNDLE_APPROVAL, FlowType.SAFE_BUNDLE_ETH])(
  'blocks %s before any permit, batch or order can be signed above the cap',
  async (flow) => {
    jest.mocked(useTradeFlowType).mockReturnValue(flow)
    const { result } = renderHook(() => useHandleSwap({ deadline: 30 }, actions), { wrapper: LinguiWrapper })
    expect(await result.current.callback()).toBe(false)
    expect(onError).toHaveBeenCalledWith('Approved amount is not sufficient!')
    expect(callWidgetHook).not.toHaveBeenCalled()
    expect(swapFlow).not.toHaveBeenCalled()
    expect(safeBundleApprovalFlow).not.toHaveBeenCalled()
    expect(safeBundleEthFlow).not.toHaveBeenCalled()
  },
)

it('allows an order already covered by existing allowance without requesting a new approval', async () => {
  jest.mocked(useTradeFlowType).mockReturnValue(FlowType.REGULAR)
  jest.mocked(useNeedsApproval).mockReturnValue(false)
  jest.mocked(useGetAmountToSignApprove).mockReturnValue(CurrencyAmount.fromRawAmount(token, '0'))
  const { result } = renderHook(() => useHandleSwap({ deadline: 30 }, actions), { wrapper: LinguiWrapper })
  await result.current.callback()
  expect(onError).not.toHaveBeenCalled()
  expect(swapFlow).toHaveBeenCalledTimes(1)
})

it('allows an exact-cap bundle without widening its approval', async () => {
  jest.mocked(useTradeFlowType).mockReturnValue(FlowType.SAFE_BUNDLE_APPROVAL)
  jest.mocked(useAmountsToSignFromQuote).mockReturnValue({ maximumSendSellAmount: cap, minimumReceiveBuyAmount: cap })
  const { result } = renderHook(() => useHandleSwap({ deadline: 30 }, actions), { wrapper: LinguiWrapper })
  await result.current.callback()
  expect(onError).not.toHaveBeenCalled()
  expect(safeBundleApprovalFlow).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ amountToApprove: cap }),
    expect.anything(),
    expect.anything(),
    expect.anything(),
  )
})

it('blocks signing until the BUY funding quote matches the current wallet and chain', async () => {
  jest.mocked(useTradeFlowType).mockReturnValue(FlowType.REGULAR)
  jest.mocked(useSwapFundingAmount).mockReturnValue(null)
  const { result } = renderHook(() => useHandleSwap({ deadline: 30 }, actions), { wrapper: LinguiWrapper })
  expect(result.current.contextIsReady).toBe(false)
  await result.current.callback()
  expect(callWidgetHook).not.toHaveBeenCalled()
  expect(swapFlow).not.toHaveBeenCalled()
})

it('rechecks the reviewed quote after the widget hook and before signing', async () => {
  jest.mocked(useTradeFlowType).mockReturnValue(FlowType.REGULAR)
  jest.mocked(useNeedsApproval).mockReturnValue(false)
  jest.mocked(callWidgetHook).mockImplementationOnce(async () => {
    jest.mocked(isQuoteExpired).mockReturnValue(true)
    return true
  })
  const { result } = renderHook(() => useHandleSwap({ deadline: 30 }, actions), { wrapper: LinguiWrapper })
  expect(await result.current.callback()).toBe(false)
  expect(onError).toHaveBeenCalledWith('The quote has expired. Review the swap again.')
  expect(swapFlow).not.toHaveBeenCalled()
})

const hype = new Token(HYPEREVM_CHAIN_ID, NATIVE_CURRENCY_ADDRESS, 18, 'HYPE')
const wrapped = new Token(HYPEREVM_CHAIN_ID, '0x5555555555555555555555555555555555555555', 18, 'WHYPE')

it.each([
  [FlowType.SAFE_BUNDLE_ETH, true, hype, false],
  [FlowType.SAFE_BUNDLE_ETH, true, wrapped, false],
  [FlowType.SAFE_BUNDLE_APPROVAL, true, hype, false],
  [FlowType.REGULAR, true, hype, false],
  [FlowType.EOA_ETH_FLOW, true, hype, false],
  [FlowType.EOA_ETH_FLOW, false, wrapped, false],
  [FlowType.EOA_ETH_FLOW, false, hype, true],
  [FlowType.REGULAR, false, HYPEREVM_USDT0, true],
  [FlowType.REGULAR, false, HYPEREVM_USDC, true],
  [FlowType.REGULAR, false, HYPEREVM_USDC, false, wrapped],
  [FlowType.REGULAR, false, HYPEREVM_USDC, false, HYPEREVM_USDC],
  [FlowType.REGULAR, false, HYPEREVM_USDC, false, new Token(999, HYPEREVM_USDT0.address, 18)],
  [FlowType.REGULAR, false, HYPEREVM_USDC, false, new Token(1, HYPEREVM_USDT0.address, 6)],
  [FlowType.REGULAR, false, HYPEREVM_USDC, false, hype, HYPEREVM_USDT0],
  [FlowType.EOA_ETH_FLOW, false, hype, true, HYPEREVM_USDC],
  [FlowType.EOA_ETH_FLOW, false, hype, false, new Token(999, token.address, 18)],
  [FlowType.EOA_ETH_FLOW, false, HYPEREVM_USDC, false],
  [FlowType.REGULAR, false, new Token(999, HYPEREVM_USDC.address, 18), false],
  [FlowType.REGULAR, false, new Token(999, token.address, 18), false],
] as const)(
  'checks HyperEVM flow %s and Safe %s before signing case %#',
  async (...[flow, isSafeWallet, sell, allowed, output, requested]) => {
    jest.mocked(useNeedsApproval).mockReturnValue(false)
    jest.mocked(useTradeFlowType).mockReturnValue(flow)
    const buy = output ?? (sell === HYPEREVM_USDT0 ? hype : HYPEREVM_USDT0)
    jest.mocked(useTradeFlowContext).mockReturnValue({
      context: {
        chainId: HYPEREVM_CHAIN_ID,
        inputAmount: CurrencyAmount.fromRawAmount(sell, '1'),
        outputAmount: CurrencyAmount.fromRawAmount(buy, '1'),
      },
      tradeConfirmActions: { onError },
      swapFlowAnalyticsContext: {},
      orderParams: { buyToken: requested ?? buy, sellToken: sell, isSafeWallet },
      tradeQuoteState: { bridgeQuote: null },
    } as unknown as TradeFlowContext)

    const { result } = renderHook(() => useHandleSwap({ deadline: 30 }, actions), { wrapper: LinguiWrapper })
    expect(result.current.contextIsReady).toBe(allowed)
    await result.current.callback()
    expect(callWidgetHook).toHaveBeenCalledTimes(allowed ? 1 : 0)
    expect(ethFlow).toHaveBeenCalledTimes(allowed && sell === hype ? 1 : 0)
    expect(swapFlow).toHaveBeenCalledTimes(allowed && sell !== hype ? 1 : 0)
    expect(safeBundleEthFlow).not.toHaveBeenCalled()
    expect(safeBundleApprovalFlow).not.toHaveBeenCalled()
  },
)

it.each([
  [FlowType.EOA_ETH_FLOW, hype, false],
  [FlowType.REGULAR, HYPEREVM_USDC, true],
] as const)('requires confirmation of missing or pending impact on HyperEVM (%s)', async (flow, sell, loading) => {
  jest.mocked(useTradePriceImpact).mockReturnValue({ loading, priceImpact: loading ? new Percent(1, 100) : undefined })
  jest.mocked(useNeedsApproval).mockReturnValue(false)
  jest.mocked(useTradeFlowType).mockReturnValue(flow)
  jest.mocked(useTradeFlowContext).mockReturnValue({
    context: {
      chainId: HYPEREVM_CHAIN_ID,
      inputAmount: CurrencyAmount.fromRawAmount(sell, '1'),
      outputAmount: CurrencyAmount.fromRawAmount(HYPEREVM_USDT0, '1'),
    },
    tradeConfirmActions: { onError },
    swapFlowAnalyticsContext: {},
    orderParams: { buyToken: HYPEREVM_USDT0, sellToken: sell },
    tradeQuoteState: { bridgeQuote: null },
  } as unknown as TradeFlowContext)
  const { result } = renderHook(() => useHandleSwap({ deadline: 30 }, actions), { wrapper: LinguiWrapper })
  await expect(result.current.callback()).resolves.toBe(false)
  expect(mockConfirmUnknown).toHaveBeenCalledWith(expect.objectContaining({ skipInput: false }))
  expect(ethFlow).not.toHaveBeenCalled()
  expect(swapFlow).not.toHaveBeenCalled()
  mockConfirmUnknown.mockImplementationOnce(async () => {
    jest.mocked(isQuoteExpired).mockReturnValue(true)
    return true
  })
  await expect(result.current.callback()).resolves.toBe(false)
  expect(onError).toHaveBeenCalled()
  expect(ethFlow).not.toHaveBeenCalled()
  expect(swapFlow).not.toHaveBeenCalled()

  mockConfirmUnknown.mockResolvedValueOnce(true)
  jest.mocked(isQuoteExpired).mockReturnValue(false)
  await result.current.callback()
  expect(flow === FlowType.EOA_ETH_FLOW ? ethFlow : swapFlow).toHaveBeenCalledTimes(1)
})
