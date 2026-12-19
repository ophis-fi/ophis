import { useWalletInfo } from '@cowprotocol/wallet'

import { useDerivedTradeState } from 'modules/trade'
import { BRIDGE_QUOTE_ACCOUNT } from 'modules/tradeQuote'

import { getBridgeRecipient } from 'common/utils/recipientAddress.utils'

export function useBridgeQuoteRecipient(): string | undefined {
  const { account } = useWalletInfo()
  const tradeState = useDerivedTradeState()

  return getBridgeRecipient(
    tradeState?.outputCurrency?.chainId,
    tradeState?.recipient,
    account || BRIDGE_QUOTE_ACCOUNT,
    tradeState?.recipientAddress,
  )
}
