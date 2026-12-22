import { useMemo } from 'react'

import { useIsBridgingEnabled } from '@cowprotocol/common-hooks'
import { useIsSmartContractWallet, useWalletInfo } from '@cowprotocol/wallet'

import { useIsCctpEnabled } from 'entities/cctp'
import { type TenetPair } from 'entities/tenet'

import { bridgeBlockedReason, type BridgeSelection } from 'modules/cctp'
import { useQuoteParams, type QuoteParams } from 'modules/tradeQuote'

import { useBridgeAccountType } from 'common/hooks/useBridgeAccountType'

import { walletRpc } from './tenetClient.service'
import { pairFor, canUseTenet } from './tenetRoute.utils'

interface Selection {
  account?: string
  blocked: string | null
  pair?: TenetPair
  raw?: string
  sell?: string
  params?: QuoteParams
  choice: string
  available: boolean
  keyBase: string
}
export function useTenetSelection(selection: BridgeSelection): Selection {
  const { input, output, enabled: selected, fixedDeadline, orderKind, amount, recipient, recipientAddress } = selection
  const { account } = useWalletInfo()
  const smart = useIsSmartContractWallet()
  const enabled = useIsBridgingEnabled()
  const pair = useMemo(() => {
    const pair = enabled ? pairFor({ input, output, enabled: selected, orderKind }) : undefined
    return fixedDeadline && pair?.swap ? undefined : pair
  }, [enabled, input, output, selected, orderKind, fixedDeadline])
  const source = pair?.swap ? undefined : pair?.source
  const accountType = useBridgeAccountType(smart, source, source ? walletRpc(source) : undefined)
  const blocked = bridgeBlockedReason(smart, accountType, recipient, recipientAddress, account)
  const raw = amount?.quotient.toString()
  const sell = input?.isToken ? input.address : undefined
  const params = useQuoteParams(pair?.swap ? raw : undefined)

  const choice = JSON.stringify([pair, sell, raw, recipient, recipientAddress])
  // Recovery uses the swap page and wallet gates even when the form has no active pair.
  const onSwapPage = useIsCctpEnabled()
  const walletBlocked = bridgeBlockedReason(smart, accountType, null, null, account)
  const available = canUseTenet(enabled, onSwapPage, walletBlocked)
  return useMemo(
    () => ({
      account,
      blocked,
      pair,
      raw,
      sell,
      params,
      choice,
      available,
      keyBase: JSON.stringify([
        choice,
        account,
        smart,
        accountType,
        available,
        params?.quoteParams?.swapSlippageBps,
        params?.appData,
      ]),
    }),
    [account, blocked, pair, raw, sell, params, choice, available, smart, accountType],
  )
}
