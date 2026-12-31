import { MAX_VALID_TO_EPOCH } from '@cowprotocol/common-utils'

import { t } from '@lingui/core/macro'
import ms from 'ms.macro'
import { acrossValidToLimit, nearValidToLimit, relayValidToLimit } from 'tradingSdk/ophisBridgeValidTo'

import { waitTime } from 'common/utils/isWaitAndSave.utils'

import { getIsFastQuote } from './getIsFastQuote'

import { TradeQuoteState } from '../state/tradeQuoteAtom'

type QuoteClock = Pick<TradeQuoteState, 'quote' | 'bridgeQuote' | 'fetchParams' | 'localQuoteTimestamp'>

const MAX_EXPIRATION_TIME = ms`1min`

function bridgeDeadline(state: QuoteClock): number {
  return Math.min(
    acrossValidToLimit(state.bridgeQuote),
    nearValidToLimit(state.bridgeQuote),
    relayValidToLimit(state.bridgeQuote),
  )
}

// Use the same local deadline for review, expiry checks and background updates.
export function getQuoteExpiry(state: QuoteClock): number | undefined {
  if (!state.quote || !state.localQuoteTimestamp || getIsFastQuote(state.fetchParams)) return undefined

  const { expiration } = state.quote.quoteResults.quoteResponse

  const timeOffset = getQuoteTimeOffset(state)

  if (!expiration || timeOffset === undefined) {
    return undefined
  }

  const serverExpiry = Math.min(Date.parse(expiration), bridgeDeadline(state) * 1000)
  if (!Number.isFinite(serverExpiry)) return undefined
  const deadline = Math.min(
    serverExpiry + timeOffset * 1000,
    state.localQuoteTimestamp * 1000 + MAX_EXPIRATION_TIME,
    state.quote.reviewDeadline ?? Infinity,
  )
  return Number.isFinite(deadline) ? deadline : undefined
}

export function isQuoteExpired(state: TradeQuoteState): boolean | undefined {
  const expiry = getQuoteExpiry(state)
  return expiry === undefined ? undefined : Date.now() >= expiry
}

export function isBlockingQuoteLoad(state: TradeQuoteState): boolean {
  return state.isLoading && (state.hasParamsChanged || !!state.error || isQuoteExpired(state) !== false)
}

/**
 * Calculate the time offset between the expected validTo and the actual quote validTo
 * validFor duration of the quote
 * quoteValidTo the timestamp when the quote is no longer valid (from API response)
 * localQuoteTimestamp the timestamp when the quote was created
 */
export function getQuoteTimeOffset(state: QuoteClock): number | undefined {
  const validFor = state.quote?.quoteResults.tradeParameters.validFor
  const quoteValidTo = state.quote?.quoteResults.quoteResponse.quote.validTo
  const localQuoteTimestamp = state.localQuoteTimestamp

  if (!validFor || !quoteValidTo || !localQuoteTimestamp) return undefined

  const expectedValidTo = localQuoteTimestamp + validFor

  return expectedValidTo - quoteValidTo
}

// A permit or recipient lookup can outlast the reviewed batch.
export function assertSwapQuoteCurrent(state: TradeQuoteState, batch: number | undefined): void {
  if (isQuoteExpired(state) !== false) throw new Error(t`The quote has expired. Review the swap again.`)
  if (batch === undefined) return
  const offset = getQuoteTimeOffset(state)
  if (offset === undefined || waitTime(Date.now(), offset) >= batch) {
    throw new Error(t`The quote or scheduled batch has changed. Review the swap again.`)
  }
}

/**
 * Calculate the validTo timestamp for the order
 */
export function getOrderValidTo(deadline: number, state: TradeQuoteState): number {
  const timeOffset = getQuoteTimeOffset(state)

  if (timeOffset === undefined) return 0

  const now = Date.now() / 1000
  const validTo = Math.floor(deadline + now - timeOffset)

  // Should not be greater than what the contract supports, nor than the order's bridge deposit allows
  return Math.min(validTo, MAX_VALID_TO_EPOCH, bridgeDeadline(state))
}
