import { isAmount, isToken, retryAfter, type ReferenceInput, type ReferenceResult } from './market-reference.ts'
import { readLimitedBody } from './readLimitedBody.ts'

// Augustus v6.2 Market chains documented at https://www.velora.xyz/docs/resources/chains-and-contracts
export const VELORA_CHAINS = new Set([1, 10, 56, 100, 130, 137, 999, 4663, 8453, 42161, 43114])
const NATIVE = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'

function matchesToken(value: unknown, decimals: unknown, expected: string): boolean {
  return (
    typeof value === 'string' &&
    value.toLowerCase() === expected &&
    typeof decimals === 'number' &&
    Number.isInteger(decimals) &&
    decimals >= 0 &&
    decimals <= 255 &&
    (expected !== NATIVE || decimals === 18)
  )
}

export async function getVeloraReference(input: ReferenceInput, signal: AbortSignal): Promise<ReferenceResult> {
  const { chainId, sellToken, buyToken, sellAmount } = input
  if (!VELORA_CHAINS.has(chainId)) return { amountOut: null, status: 0, reason: 'unsupported' }
  if (
    !isToken(sellToken) ||
    !isToken(buyToken) ||
    !isAmount(sellAmount) ||
    sellToken.toLowerCase() === buyToken.toLowerCase()
  ) {
    return { amountOut: null, status: 0, reason: 'invalid_input' }
  }
  // Ophis and Velora share the native sentinel. Let Velora resolve listed ERC-20s without guessing decimals.
  const srcToken = sellToken.toLowerCase()
  const destToken = buyToken.toLowerCase()
  const params = new URLSearchParams({
    network: String(chainId),
    srcToken,
    destToken,
    amount: sellAmount,
    side: 'SELL',
    version: '6.2',
    partner: 'ophis',
  })
  const response = await fetch('https://api.velora.xyz/prices?' + params, {
    signal,
    redirect: 'manual',
    headers: { accept: 'application/json' },
  })
  const { status } = response
  if (status !== 200 && status !== 400 && status !== 404) {
    void response.body?.cancel().catch(() => undefined)
    if (status === 429) {
      return { amountOut: null, status, reason: 'rate_limited', retryAfterSec: retryAfter(response) }
    }
    return { amountOut: null, status, reason: 'upstream' }
  }

  const invalid: ReferenceResult = { amountOut: null, status, reason: 'invalid_response' }
  let route: Record<string, unknown> | undefined
  try {
    const body = JSON.parse(await readLimitedBody(response, status === 200 ? 256 * 1024 : 4096))
    if (status !== 200) {
      // Velora uses a string error for unlisted tokens and unavailable routes.
      const noRoute = ['Token not found', 'No routes found', 'Invalid token'].includes(body?.error)
      return { amountOut: null, status, reason: noRoute ? 'no_route' : 'upstream' }
    }
    route = body?.priceRoute
  } catch (error) {
    if (signal.aborted || (error instanceof Error && error.name === 'AbortError')) throw error
    return invalid
  }
  if (
    !route ||
    route.network !== chainId ||
    route.side !== 'SELL' ||
    route.version !== '6.2' ||
    route.srcAmount !== sellAmount ||
    !isAmount(route.destAmount) ||
    route.partnerFee !== 0 ||
    !matchesToken(route.srcToken, route.srcDecimals, srcToken) ||
    !matchesToken(route.destToken, route.destDecimals, destToken)
  )
    return invalid
  return { amountOut: route.destAmount, status, reason: 'ok' }
}
