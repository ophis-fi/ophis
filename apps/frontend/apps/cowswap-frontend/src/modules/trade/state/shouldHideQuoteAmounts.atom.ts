import { atom } from 'jotai'

import { currentTradeQuoteAtom, isBlockingQuoteLoad } from 'modules/tradeQuote'

import { isNonEvmRecipientChain } from 'common/utils/recipientAddress.utils'

import { derivedTradeStateAtom } from './derivedTradeStateAtom'

export const shouldHideQuoteAmountsAtom = atom((get) => {
  const tradeQuote = get(currentTradeQuoteAtom)
  const { error, quote, isStaleDestination } = tradeQuote
  const destinationChainId = get(derivedTradeStateAtom)?.outputCurrency?.chainId

  return Boolean(
    isBlockingQuoteLoad(tradeQuote) ||
      error ||
      isStaleDestination ||
      (isNonEvmRecipientChain(destinationChainId) && !quote),
  )
})
