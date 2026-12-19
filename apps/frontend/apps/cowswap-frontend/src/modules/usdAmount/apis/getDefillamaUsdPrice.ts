import { FractionUtils } from '@cowprotocol/common-utils'
import { getAddressKey, SupportedChainId } from '@cowprotocol/cow-sdk'
import { Fraction, Token } from '@cowprotocol/currency'

import ms from 'ms.macro'

import { fetchWithRateLimit } from 'common/utils/fetch'

import { RateLimitError, UnknownCurrencyError, UnsupportedPlatformError } from './errors'

interface DefillamaUsdQuote {
  coins: {
    [chainAndAddress: string]: {
      price: number
    }
  }
}

export const DEFILLAMA_PLATFORMS: Record<SupportedChainId, string | null> = {
  [SupportedChainId.MAINNET]: 'ethereum',
  [SupportedChainId.GNOSIS_CHAIN]: 'xdai',
  [SupportedChainId.ARBITRUM_ONE]: 'arbitrum-one',
  [SupportedChainId.BASE]: 'base',
  [SupportedChainId.SEPOLIA]: null,
  [SupportedChainId.POLYGON]: 'polygon',
  [SupportedChainId.AVALANCHE]: 'avalanche',
  [SupportedChainId.BNB]: 'bsc', // BNB Chain is called BSC in Defillama
  [SupportedChainId.LINEA]: 'linea',
  [SupportedChainId.PLASMA]: 'plasma',
  [SupportedChainId.INK]: 'ink',
  // Ophis fork: OP mainnet (chain 10)
  [10 as unknown as SupportedChainId]: 'optimism',
  // Robinhood Chain is not listed by DefiLlama yet; disable this source
  // explicitly instead of guessing a platform slug.
  [4663 as unknown as SupportedChainId]: null,
}

export const BITCOIN_PRICE_KEY = 'coingecko:bitcoin'

const BASE_URL = 'https://coins.llama.fi/prices/current'
/**
 * This is a text of 429 HTTP code
 * https://saturncloud.io/blog/catching-javascript-fetch-failing-with-cloudflare-429-missing-cors-header/
 */
const FAILED_FETCH_ERROR = 'Failed to fetch'

/**
 * Shared DefiLlama budget. Exported so every caller of coins.llama.fi goes
 * through ONE limiter: a second instance would mean two independent 2 req/s
 * budgets against the same host, which is how you earn the 1-minute 429
 * cool-off that DEFILLAMA_RATE_LIMIT_TIMEOUT exists to absorb.
 */
export const defillamaFetchRateLimited = fetchWithRateLimit({
  // Allow 2 requests per second
  rateLimit: {
    tokensPerInterval: 2,
    interval: 'second',
  },
  // 2 retry attempts with 100ms delay
  backoff: {
    maxDelay: ms`0.1s`,
    numOfAttempts: 2,
  },
})

export const DEFILLAMA_RATE_LIMIT_TIMEOUT = ms`1m`

export async function getDefillamaUsdPrice(currency: Token): Promise<Fraction | null> {
  const platform = DEFILLAMA_PLATFORMS[currency.chainId as SupportedChainId]

  if (!platform) throw new UnsupportedPlatformError({ cause: `Defillama does not support chain '${currency.chainId}'` })

  const key = `${platform}:${getAddressKey(currency.address)}`
  const url = `${BASE_URL}/${key}`

  return defillamaFetchRateLimited(url)
    .then((res) => res.json())
    .catch((error) => {
      if (error.message.includes(FAILED_FETCH_ERROR)) {
        throw new RateLimitError({ cause: error })
      }

      return Promise.reject(error)
    })
    .then((res: DefillamaUsdQuote) => {
      const value = res.coins[key]?.price

      if (value === undefined) {
        throw new UnknownCurrencyError({
          cause: `Defillama did not return a price for '${currency.address}' on chain '${currency.chainId}'`,
        })
      }

      return FractionUtils.fromNumber(value)
    })
}

export async function getBitcoinUsdPrice(): Promise<Fraction | null> {
  try {
    const response = await defillamaFetchRateLimited(BASE_URL + '/' + BITCOIN_PRICE_KEY)
    if (!response.ok) return null
    return parseBitcoinPrice((await response.json())?.coins?.[BITCOIN_PRICE_KEY])
  } catch {
    return null
  }
}

function parseBitcoinPrice({
  price,
  timestamp,
  symbol,
}: {
  price: number
  timestamp: number
  symbol: string
}): Fraction | null {
  if (symbol !== 'BTC' || !Number.isFinite(price) || price <= 0 || !Number.isSafeInteger(timestamp)) return null
  const age = Date.now() - timestamp * 1000
  if (age < -60000 || age > 15 * 60000) return null
  return FractionUtils.fromNumber(price)
}
