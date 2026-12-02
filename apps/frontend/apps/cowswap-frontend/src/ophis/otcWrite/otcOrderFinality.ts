import { withTimeout } from '@cowprotocol/common-utils'
import { areAddressesEqual } from '@cowprotocol/cow-sdk'

import { OPHIS_ETHEREUM_OTC_MANIFEST, readOtcOrder } from 'ophis/otc'

import type { OtcWriteClient } from './otcWrite.types'
import type { OtcBlock, OtcManifest, OtcOrder, OtcOrderReadResult } from 'ophis/otc'

// Stop legacy taker writes if the node's finalized checkpoint falls 30 minutes behind its verified head.
const MAX_FINALITY_LAG_SECONDS = 30n * 60n

export function sameOrder(expected: OtcOrder, current: OtcOrder): boolean {
  return (
    expected.orderId === current.orderId &&
    areAddressesEqual(expected.maker, current.maker) &&
    expected.active === current.active &&
    areAddressesEqual(expected.tokenA, current.tokenA) &&
    expected.amountA === current.amountA &&
    areAddressesEqual(expected.tokenB, current.tokenB) &&
    expected.amountB === current.amountB
  )
}

function invalidCheckpoint(finalized: OtcBlock, head: OtcOrderReadResult): boolean {
  return (
    !finalized.hash ||
    finalized.number > head.blockNumber ||
    (finalized.number === head.blockNumber && finalized.hash !== head.blockHash) ||
    finalized.timestamp > head.timestamp ||
    head.timestamp - finalized.timestamp > MAX_FINALITY_LAG_SECONDS
  )
}

export async function getOtcFinalityIssue(
  client: OtcWriteClient,
  reviewed: OtcOrder,
  head: OtcOrderReadResult,
  manifest: OtcManifest = OPHIS_ETHEREUM_OTC_MANIFEST,
): Promise<string | null> {
  const unavailable = 'Ethereum finality is unavailable. Try again before approving or filling.'
  try {
    const finalized = await withTimeout(client.getFinalizedBlock(), manifest.readTimeoutMs, unavailable)
    if (invalidCheckpoint(finalized, head)) return unavailable
    const { order } = await readOtcOrder(client, reviewed.orderId, manifest, finalized)
    return order?.active && sameOrder(reviewed, order) ? null : 'Waiting for Ethereum to finalize the reviewed order.'
  } catch {
    return unavailable
  }
}
