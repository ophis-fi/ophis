import { useAtomValue, useSetAtom } from 'jotai'
import { useEffect } from 'react'

import { solanaConnectionAtom } from 'entities/solana'

import { sellAmountStateAtom } from '../state/assets.atoms'
import {
  nativeSolanaBusyAtom,
  quoteFormAtom,
  nativeSolanaQuoteErrorAtom,
  nativeSolanaReviewAtom,
  requestNativeSolanaQuoteAtom,
} from '../state/trade.atoms'

export function useAutomaticSolanaQuote(): boolean {
  const form = useAtomValue(quoteFormAtom)
  const owner = useAtomValue(solanaConnectionAtom)
  const review = useAtomValue(nativeSolanaReviewAtom)
  const quoteError = useAtomValue(nativeSolanaQuoteErrorAtom)
  const request = useSetAtom(requestNativeSolanaQuoteAtom)
  const busy = useAtomValue(nativeSolanaBusyAtom)
  const { valid, exceeds, solShortfall, estimatingTokenOrder, scaledStock } = useAtomValue(sellAmountStateAtom)
  const canQuote = !!owner && !!form.buyMint && valid && !exceeds && !solShortfall && !estimatingTokenOrder && !busy
  useEffect(() => {
    if (!canQuote || scaledStock || review || quoteError) return
    const controller = new AbortController()
    const fetchQuote = (): void => {
      void request(controller.signal)
    }
    const timer = window.setTimeout(() => {
      if (document.visibilityState === 'hidden')
        document.addEventListener('visibilitychange', fetchQuote, { once: true })
      else fetchQuote()
    }, 350)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', fetchQuote)
    }
  }, [canQuote, form, owner, quoteError, request, review, scaledStock])
  return canQuote
}
