import {
  ARC_CHAIN_ID,
  ARC_USDC,
  ARC_EURC,
  HYPEREVM_CHAIN_ID,
  HYPEREVM_ENABLED,
  HYPEREVM_USDT0,
  NATIVE_CURRENCIES,
  TokenWithLogo,
  USDC,
  WRAPPED_NATIVE_CURRENCIES as WETH,
} from '@cowprotocol/common-const'
import { OrderKind, SupportedChainId } from '@cowprotocol/cow-sdk'

export interface TradeUrlParams {
  readonly chainId: string | undefined
  readonly inputCurrencyId: string | undefined
  readonly outputCurrencyId: string | undefined
  readonly inputCurrencyAmount: string | undefined
  readonly outputCurrencyAmount: string | undefined
  readonly orderKind: OrderKind | undefined
  readonly targetChainId?: string
}

export interface TradeRawState {
  readonly chainId: number | null
  readonly targetChainId: number | null
  readonly inputCurrencyId: string | null
  readonly outputCurrencyId: string | null
  readonly recipient?: string | null
  readonly recipientAddress?: string | null
}

export interface ExtendedTradeRawState extends TradeRawState {
  readonly inputCurrencyAmount: string | null
  readonly outputCurrencyAmount: string | null
  readonly orderKind: OrderKind
}

export type TradeCurrenciesIds = Pick<TradeRawState, 'inputCurrencyId' | 'outputCurrencyId'>
export type TradeCurrencies = {
  inputCurrency: TokenWithLogo | null
  outputCurrency: TokenWithLogo | null
}

export function getDefaultCurrencies(chainId: SupportedChainId | null): TradeCurrencies {
  if (HYPEREVM_ENABLED && chainId === HYPEREVM_CHAIN_ID) {
    return { inputCurrency: NATIVE_CURRENCIES[chainId], outputCurrency: HYPEREVM_USDT0 }
  }
  if (chainId === ARC_CHAIN_ID) return { inputCurrency: ARC_USDC, outputCurrency: ARC_EURC }
  return {
    inputCurrency: chainId ? WETH[chainId] || null : null,
    outputCurrency: chainId ? USDC[chainId] || null : null,
  }
}

export function getDefaultTradeRawState(chainId: SupportedChainId | null): TradeRawState {
  const { inputCurrency, outputCurrency } = getDefaultCurrencies(chainId)

  return {
    chainId,
    targetChainId: null,
    inputCurrencyId: inputCurrency?.symbol || null, // Currently WETH/wxDAI, less likely to be duplicated, symbol is fine
    outputCurrencyId: outputCurrency?.address || null, // Currently USDC, more likely to be duplicated, better to use address
    recipient: null,
    recipientAddress: null,
  }
}
