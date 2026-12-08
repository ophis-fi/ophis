import { useMemo } from 'react'

import { useIsBridgingEnabled } from '@cowprotocol/common-hooks'
import { OrderKind } from '@cowprotocol/cow-sdk'
import { type Currency, CurrencyAmount } from '@cowprotocol/currency'
import { useAccountType, useIsSmartContractWallet, useWalletInfo } from '@cowprotocol/wallet'

import { paxosPathRouteAsset, type PaxosPathAsset } from 'entities/paxosPath'

import { bridgeBlockedReason, bridgeWidgetParams, type BridgeSelection } from 'modules/cctp'
import { type TradeWidgetParams } from 'modules/trade'

import { paxosPathTokenAmount } from './paxosPath.service'
import { type PaxosPathFlow, usePaxosPathTransfer } from './usePaxosPathTransfer'

export interface PaxosPathSwapRoute {
  params: Partial<TradeWidgetParams>
  active: boolean
  asset: PaxosPathAsset | undefined
  flow: PaxosPathFlow
  blocked: string | null
  output: CurrencyAmount<Currency> | null
}

export function usePaxosPathSwapRoute(selection: BridgeSelection): PaxosPathSwapRoute {
  const { enabled, input, output, amount, recipient, recipientAddress, orderKind } = selection
  const { account } = useWalletInfo()
  const smartWallet = useIsSmartContractWallet()
  const accountType = useAccountType()
  const bridgingEnabled = useIsBridgingEnabled()
  // The burn takes the exact sell amount, so PATH is a sell-only route like the other wallet bridges.
  const asset =
    enabled && bridgingEnabled && orderKind === OrderKind.SELL ? paxosPathRouteAsset(input, output) : undefined
  const blocked = bridgeBlockedReason(smartWallet, accountType, recipient, recipientAddress, account)
  const flow = usePaxosPathTransfer(
    JSON.stringify([
      asset,
      input?.chainId,
      output?.chainId,
      amount?.quotient.toString(),
      recipient,
      recipientAddress,
      account,
      smartWallet,
      accountType,
    ]),
  )
  const active = !!asset && !blocked
  const { quote, busy } = flow
  return useMemo(() => {
    const quoted = active && !!quote && quote.source === input?.chainId && quote.destination === output?.chainId
    return {
      params: bridgeWidgetParams(active, busy),
      active,
      asset,
      flow,
      blocked,
      output:
        quoted && output && quote.asset === asset
          ? CurrencyAmount.fromRawAmount(
              output,
              paxosPathTokenAmount(BigInt(quote.amount) - BigInt(quote.fee), asset).toString(),
            )
          : null,
    }
  }, [active, asset, blocked, busy, flow, input, output, quote])
}
