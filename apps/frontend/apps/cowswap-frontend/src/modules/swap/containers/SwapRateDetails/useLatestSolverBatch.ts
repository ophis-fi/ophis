import { SupportedChainId } from '@cowprotocol/cow-sdk'

import { orderBookApi } from 'cowSdk'
import useSWR from 'swr'

interface BatchOrder {
  id: string
  sellToken: string
  buyToken: string
  sellAmount: string
  buyAmount: string
}
interface BatchSolution {
  solverAddress: string
  ranking: number
  isWinner: boolean
  orders: BatchOrder[]
}
interface SolverBatch {
  auctionId: number
  solutions: BatchSolution[]
}

const address = /^0x[0-9a-f]{40}$/i
function isAddress(value: unknown): value is string {
  return typeof value === 'string' && address.test(value)
}
function isAmount(value: unknown): value is string {
  return typeof value === 'string' && /^[1-9]\d{0,77}$/.test(value) && BigInt(value) < 1n << 256n
}
function isOrder(value: BatchOrder): boolean {
  return (
    !!value &&
    typeof value.id === 'string' &&
    /^0x[0-9a-f]{112}$/i.test(value.id) &&
    isAddress(value.sellToken) &&
    isAddress(value.buyToken) &&
    isAmount(value.sellAmount) &&
    isAmount(value.buyAmount)
  )
}

export function parseSolverBatch(value: Partial<SolverBatch> | null): SolverBatch | null {
  if (
    !value ||
    typeof value.auctionId !== 'number' ||
    !Number.isSafeInteger(value.auctionId) ||
    !Array.isArray(value.solutions)
  )
    return null
  return {
    auctionId: value.auctionId,
    solutions: value.solutions
      .filter(
        (s) =>
          s &&
          isAddress(s.solverAddress) &&
          Number.isSafeInteger(s.ranking) &&
          s.ranking > 0 &&
          typeof s.isWinner === 'boolean' &&
          Array.isArray(s.orders),
      )
      .map((s) => ({ ...s, orders: s.orders.filter(isOrder) }))
      .sort((a, b) => a.ranking - b.ranking),
  }
}

async function fetchBatch(url: string): Promise<SolverBatch | null> {
  const response = await fetch(url)
  if (!response.ok) return null
  return parseSolverBatch(await response.json())
}

export function useLatestSolverBatch(chainId: SupportedChainId): SolverBatch | null | undefined {
  const base = orderBookApi.context.baseUrls?.[chainId]
  const { data, error } = useSWR(base ? base + '/api/v2/solver_competition/latest' : null, fetchBatch, {
    refreshInterval: 30000,
    shouldRetryOnError: false,
    revalidateOnFocus: false,
  })
  return error || !base ? null : data
}
