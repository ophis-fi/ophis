import { useIsBridgingEnabled } from '@cowprotocol/common-hooks'
import { areAddressesEqual, OrderKind } from '@cowprotocol/cow-sdk'
import { Currency, CurrencyAmount } from '@cowprotocol/currency'
import { AccountType } from '@cowprotocol/types'
import { useIsSmartContractWallet, useWalletInfo } from '@cowprotocol/wallet'

import { cctpNetwork, cctpRouteAsset } from 'entities/cctp'

import { type TradeWidgetParams } from 'modules/trade'

import { useBridgeAccountType } from 'common/hooks/useBridgeAccountType'

import { type BtcSwapPending } from './btcSwapState'
import { type CctpQuote } from './cctp.service'
import { type CctpSelection, useBridgeSelection } from './useBridgeSelection'
import { useBtcCctpSwap } from './useBtcCctpSwap'
import { useCctpTransfer } from './useCctpTransfer'

function useCctpAccountType(
  selection: CctpSelection,
  enabled: boolean,
  smart: boolean | undefined,
): AccountType | null | undefined {
  const { orderKind, input, output } = selection
  const source =
    enabled && orderKind === OrderKind.SELL && cctpRouteAsset(input, output) === 'USDC' ? input?.chainId : undefined
  return useBridgeAccountType(smart, source, source ? cctpNetwork(source).rpc : undefined)
}

export function useCctpSwapRoute(selection: CctpSelection): {
  params: Partial<TradeWidgetParams>
  active: boolean
  circle: boolean
  arcPair: boolean
  outbound?: ReturnType<typeof useBridgeSelection>['outbound']
  asset: ReturnType<typeof cctpRouteAsset>
  flow: ReturnType<typeof useCctpTransfer>
  output: CurrencyAmount<Currency> | null
  blocked: string | null
  conversion: boolean
  btc: ReturnType<typeof useBtcCctpSwap>
  canBridge: boolean
} {
  const { enabled, input, output, amount, recipient, recipientAddress } = selection
  const { account } = useWalletInfo()
  const smartWallet = useIsSmartContractWallet()
  const bridgingEnabled = useIsBridgingEnabled()
  const enabledHere = enabled && bridgingEnabled
  const accountType = useCctpAccountType(selection, enabledHere, smartWallet)
  const blocked = cctpBlockedReason(smartWallet, accountType, recipient, recipientAddress, account)
  const { arcPair, asset, conversion, key, outbound, circle } = useBridgeSelection(selection, enabledHere, blocked, [
    account,
    smartWallet,
    accountType,
  ])
  const flow = useCctpTransfer(key)
  const swapAmount = conversion ? amount : undefined
  const btc = useBtcCctpSwap(flow, key, swapAmount?.toExact(), swapAmount?.quotient.toString())
  const active = (!!asset || !!outbound) && !blocked
  const validQuote = cctpVisibleQuote(flow.quote, btc.pending, account, active, enabledHere)
  return {
    params: cctpWidgetParams(active, flow.busy),
    active,
    circle,
    conversion,
    arcPair,
    outbound,
    btc,
    canBridge: enabledHere,
    asset,
    flow: { ...flow, quote: validQuote },
    blocked,
    output: cctpOutputAmount(validQuote || btc.quote?.bridge, input, output, asset, active && circle),
  }
}

function cctpOutputAmount(
  quote: CctpQuote | null | undefined,
  input: Currency | null | undefined,
  output: Currency | null | undefined,
  asset: ReturnType<typeof cctpRouteAsset>,
  visible: boolean,
): CurrencyAmount<Currency> | null {
  if (
    !visible ||
    !quote ||
    !input ||
    !output ||
    asset !== (quote.asset ?? 'USDC') ||
    quote.source !== input.chainId ||
    quote.destination !== output.chainId
  )
    return null
  return CurrencyAmount.fromRawAmount(output, (BigInt(quote.amount) - BigInt(quote.maxFee)).toString())
}

// Shared by every direct wallet bridge: the recipient is the connected personal wallet.
export function cctpBlockedReason(
  smartWallet: boolean | undefined,
  accountType: AccountType | null | undefined,
  recipient: string | null | undefined,
  recipientAddress: string | null | undefined,
  account: string | undefined,
): string | null {
  const personalOnly = 'Direct bridging requires a personal wallet without code on the source network.'
  if (smartWallet) return personalOnly
  if (account && accountType === undefined)
    return 'Checking wallet type for direct bridging. Other routes may appear meanwhile.'
  if (accountType === null)
    return 'Unable to verify this wallet for direct bridging. Other routes may still be available.'
  if (account && accountType !== AccountType.EOA) return personalOnly
  if (recipient && !areAddressesEqual(recipientAddress || recipient, account))
    return 'This bridge delivers to your connected wallet. Clear the custom recipient to continue.'
  return null
}

function cctpVisibleQuote(
  quote: CctpQuote | null,
  pending: BtcSwapPending | null,
  account: string | undefined,
  active: boolean,
  enabled: boolean,
): CctpQuote | null {
  if (!enabled) return null
  if (!quote?.swapOrderUid) return active ? quote : null
  if (!pending) return null
  const recoveryMatches = [
    quote.swapOrderUid === pending.orderUid,
    quote.source === 1,
    quote.destination === 5042,
    quote.asset === 'cirBTC',
    areAddressesEqual(quote.owner, pending.owner),
    areAddressesEqual(quote.owner, account),
  ].every(Boolean)
  return recoveryMatches ? quote : null
}

export function cctpWidgetParams(active: boolean, busy: string): Partial<TradeWidgetParams> {
  return active
    ? {
        disableQuotePolling: true,
        disableTradeNotifications: true,
        isPriceStatic: true,
        disablePriceImpact: true,
        hideTradeWarnings: true,
        isTradePriceUpdating: !!busy,
        inputsDisabled: !!busy,
        disableTokenSwitch: true,
      }
    : {}
}
