import { atom } from 'jotai'
import { atomWithStorage } from 'jotai/utils'

import { OPHIS_SOLANA_CONFIG, solanaConnectionAtom, type SolanaConnection } from 'entities/solana'
import { atomWithQuery, queryClientAtom } from 'jotai-tanstack-query'

import { supportsJitoForSwap } from '../services/jito.service'
import { privateSettlementEnabled } from '../services/privateSettlement.service'
import {
  loadNativeSolanaQuote,
  nativeSolanaContext,
  nativeSolanaErrorMessage,
  type NativeSolanaForm,
  type NativeSolanaReview,
} from '../services/trade.service'

export const privateUsdcToSol: NativeSolanaForm = {
  sellMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  buyMint: 'SOL',
  amount: '0.10',
  slippageBps: 50,
}

export const nativeSolanaFormAtom = atom<Omit<NativeSolanaForm, 'jitoProtection'>>(
  privateSettlementEnabled && new URLSearchParams(window.location.search).get('review') === 'solfi'
    ? privateUsdcToSol
    : { sellMint: 'SOL', buyMint: '', amount: '', slippageBps: 50 },
)
export const jitoPreferenceAtom = atomWithStorage('ophisSolanaJitoProtection:v0', true, undefined, { getOnInit: true })
export const nativeSolanaContextQuery = {
  queryKey: [
    'solana-chain-context',
    OPHIS_SOLANA_CONFIG?.api,
    OPHIS_SOLANA_CONFIG?.genesis,
    OPHIS_SOLANA_CONFIG?.program,
  ],
  queryFn: () => {
    if (!OPHIS_SOLANA_CONFIG) throw Error('Solana trading is unavailable.')
    return nativeSolanaContext(OPHIS_SOLANA_CONFIG)
  },
  staleTime: 30_000,
  retry: false,
}
const contextAtom = atomWithQuery(() => nativeSolanaContextQuery)
export const jitoAvailableAtom = atom((get) => {
  const owner = get(solanaConnectionAtom)
  if (
    OPHIS_SOLANA_CONFIG?.chain !== 'solana:mainnet' ||
    !owner ||
    !supportsJitoForSwap(owner, get(nativeSolanaFormAtom))
  )
    return false
  // Until the server capability arrives, the quote request resolves it from a fresh chain context.
  const context = get(contextAtom).data
  return context?.jitoProtection || undefined
})
export const quoteFormAtom = atom((get) => ({
  ...get(nativeSolanaFormAtom),
  jitoProtection: get(jitoPreferenceAtom) !== false && get(jitoAvailableAtom),
}))
export const nativeSolanaBusyAtom = atom(false)
export const nativeSolanaErrorAtom = atom<string | null>(null)
const reviewAtom = atom<NativeSolanaReview | null>(null)
export const nativeSolanaReviewAtom = atom((get) => {
  const review = get(reviewAtom)
  return review?.form === get(quoteFormAtom) && review?.connection === get(solanaConnectionAtom) ? review : null
})

const quoteFailureAtom = atom<{ form: NativeSolanaForm; connection: SolanaConnection; message: string } | null>(null)
export const nativeSolanaQuoteErrorAtom = atom((get) => {
  const failure = get(quoteFailureAtom)
  return failure?.form === get(quoteFormAtom) && failure.connection === get(solanaConnectionAtom)
    ? failure.message
    : null
})

export const clearNativeSolanaReviewAtom = atom(null, (_get, set) => {
  set(reviewAtom, null)
  set(quoteFailureAtom, null)
})

export const requestNativeSolanaQuoteAtom = atom(null, async (get, set, signal?: AbortSignal) => {
  const config = OPHIS_SOLANA_CONFIG
  const connection = get(solanaConnectionAtom)
  const form = get(quoteFormAtom)
  if (!config || !connection || get(nativeSolanaBusyAtom)) return
  const isCurrent = (): boolean =>
    !signal?.aborted && get(quoteFormAtom) === form && get(solanaConnectionAtom) === connection
  set(clearNativeSolanaReviewAtom)
  try {
    const review = await loadNativeSolanaQuote(config, connection, form, signal, (context) => {
      if (isCurrent()) get(queryClientAtom).setQueryData(nativeSolanaContextQuery.queryKey, context)
    })
    if (!(Date.parse(review.quote.expiration) > Date.now()))
      throw Error('The quote expired. Refresh the quote to continue.')
    if (isCurrent()) set(reviewAtom, review)
  } catch (error: unknown) {
    if (isCurrent()) set(quoteFailureAtom, { form, connection, message: nativeSolanaErrorMessage(error) })
  }
})
