import { useEffect, useMemo, useState } from 'react'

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
  /** Hands this selection back to the other routes, until the selection changes. */
  decline(): void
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
  const selected = [asset, input?.chainId, output?.chainId, amount?.quotient.toString(), recipient, recipientAddress]
  const key = JSON.stringify([...selected, account, smartWallet, accountType])
  const flow = usePaxosPathTransfer(key)
  // Other providers may serve the pair too: the user hands this selection back to them, whichever wallet connects.
  const choice = JSON.stringify(selected)
  const [declined, setDeclined] = useState<string | null>(null)
  // A new selection ends the decline: coming back to this one offers PATH again.
  useEffect(() => setDeclined(null), [choice])
  const active = !!asset && !blocked && declined !== choice
  const { quote, busy } = flow
  return useMemo(() => {
    const quoted = active && !!quote && quote.source === input?.chainId && quote.destination === output?.chainId
    return {
      params: bridgeWidgetParams(active, busy),
      active,
      asset,
      flow,
      blocked,
      decline: () => setDeclined(choice),
      output:
        quoted && output && quote.asset === asset
          ? CurrencyAmount.fromRawAmount(
              output,
              paxosPathTokenAmount(BigInt(quote.amount) - BigInt(quote.fee), asset).toString(),
            )
          : null,
    }
  }, [active, asset, blocked, busy, choice, flow, input, output, quote])
}
