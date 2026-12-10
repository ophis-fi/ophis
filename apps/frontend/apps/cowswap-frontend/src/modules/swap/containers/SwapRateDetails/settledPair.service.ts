import { areAddressesEqual, CompetitionOrderStatus, getAddressKey } from '@cowprotocol/cow-sdk'

import { z } from 'zod'

const address = z.string().regex(/^0x[0-9a-f]{40}$/i)
const hash = z.string().regex(/^0x[0-9a-f]{64}$/i)
const uid = z.string().regex(/^0x[0-9a-f]{112}$/i)
const amount = z
  .string()
  .regex(/^[1-9]\d{0,77}$/)
  .pipe(z.string().refine((value) => BigInt(value) < 1n << 256n))
const order = z.object({ id: uid, sellToken: address, buyToken: address, sellAmount: amount, buyAmount: amount })
const solution = z.object({
  solverAddress: address,
  isWinner: z.boolean(),
  filteredOut: z.boolean(),
  txHash: hash.nullable(),
  orders: z.array(order),
})
const batch = z.object({
  auctionId: z.number().int().nonnegative().safe(),
  solutions: z.array(solution).transform((solutions) => solutions.filter((s) => !s.filteredOut)),
})
const fill = order.omit({ id: true }).extend({ orderUid: uid, txHash: hash })
const status = z.object({
  type: z.literal(CompetitionOrderStatus.type.TRADED),
  value: z.array(
    z.object({
      solver: z.string().min(1).max(128),
      executedAmounts: z.object({ sell: z.string(), buy: z.string() }).nullish(),
    }),
  ),
})
type Batch = z.infer<typeof batch>
type Order = z.infer<typeof order>

export interface SolverBid {
  solver: string
  address: string
  buyAmount: string
  sellAmount: string
  settled: boolean
}
export interface SettledPair {
  auctionId: number
  order: Order
  txHash: string
  bids: SolverBid[]
}

async function read(base: string, path: string, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(base + path, { signal, credentials: 'omit' })
  if (response.status === 404) return null
  if (!response.ok) throw new Error('Orderbook data unavailable')
  return response.json()
}

function bidsForOrder(data: Batch, executed: Order, txHash: string, rawStatus: unknown): SolverBid[] {
  const parsed = status.safeParse(rawStatus)
  const entries = parsed.success ? parsed.data.value : []
  const bids = new Map<string, SolverBid>()
  const participants = data.solutions.flatMap((solution) => {
    const bid = solution.orders.find(
      (o) =>
        o.id === executed.id &&
        areAddressesEqual(o.sellToken, executed.sellToken) &&
        areAddressesEqual(o.buyToken, executed.buyToken),
    )
    return bid ? [{ solution, bid }] : []
  })
  for (const { solution, bid } of participants) {
    const senders = new Set(
      participants
        .filter((p) => p.bid.buyAmount === bid.buyAmount && p.bid.sellAmount === bid.sellAmount)
        .map((p) => getAddressKey(p.solution.solverAddress)),
    )
    const names = new Set(
      entries
        .filter(
          (s) =>
            s.executedAmounts?.sell === bid.sellAmount &&
            s.executedAmounts.buy === bid.buyAmount &&
            (address.safeParse(s.solver).success
              ? areAddressesEqual(s.solver, solution.solverAddress)
              : senders.size === 1),
        )
        .map((s) => s.solver),
    )
    const solver = names.size === 1 ? [...names][0] : solution.solverAddress
    const settled =
      solution.isWinner &&
      solution.txHash === txHash &&
      bid.buyAmount === executed.buyAmount &&
      bid.sellAmount === executed.sellAmount
    const candidate = {
      solver,
      address: solution.solverAddress,
      buyAmount: bid.buyAmount,
      sellAmount: bid.sellAmount,
      settled,
    }
    const key = getAddressKey(solution.solverAddress) + ':' + solver
    const previous = bids.get(key)
    if (!previous || compareBids(candidate, previous) < 0) bids.set(key, candidate)
  }
  return [...bids.values()].sort(compareBids)
}

function compareBids(a: SolverBid, b: SolverBid): number {
  if (a.settled !== b.settled) return Number(b.settled) - Number(a.settled)
  const difference = BigInt(b.buyAmount) * BigInt(a.sellAmount) - BigInt(a.buyAmount) * BigInt(b.sellAmount)
  return difference < 0n ? -1 : difference > 0n ? 1 : 0
}

export async function fetchSettledPair(
  base: string,
  sell: string,
  buy: string,
  signal: AbortSignal,
): Promise<SettledPair | null> {
  // Bound requests on sparse markets. Only publish an order confirmed by the trade index.
  let id: string | number = 'latest'
  for (let i = 0; i < 5; i++) {
    const raw = await read(base, '/api/v2/solver_competition/' + id, signal)
    if (raw === null) {
      if (typeof id !== 'number' || id === 0) break
      id--
      continue
    }
    const data = batch.parse(raw)
    if (typeof id === 'number' && id !== data.auctionId) return null
    const settlement = await confirmedSettlement(data, base, sell, buy, signal)
    if (settlement) return settlement
    if (data.auctionId === 0) break
    id = data.auctionId - 1
  }
  return null
}

async function confirmedSettlement(
  data: Batch,
  base: string,
  sell: string,
  buy: string,
  signal: AbortSignal,
): Promise<SettledPair | null> {
  const candidates = data.solutions
    .filter((s) => s.isWinner && s.txHash)
    .flatMap((s) =>
      s.orders
        .filter((o) => areAddressesEqual(o.sellToken, sell) && areAddressesEqual(o.buyToken, buy))
        .map((order) => ({ order, txHash: s.txHash })),
    )
  for (const { order: match, txHash } of candidates) {
    const trades = z.array(fill).parse(await read(base, '/api/v1/trades?orderUid=' + match.id, signal))
    const executed = trades.find(
      (t) =>
        t.orderUid === match.id &&
        t.txHash === txHash &&
        areAddressesEqual(t.sellToken, sell) &&
        areAddressesEqual(t.buyToken, buy) &&
        t.sellAmount === match.sellAmount &&
        t.buyAmount === match.buyAmount,
    )
    if (!executed) continue
    const orderStatus = await read(base, '/api/v1/orders/' + match.id + '/status', signal).catch(() => null)
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
    return {
      auctionId: data.auctionId,
      txHash: executed.txHash,
      order: match,
      bids: bidsForOrder(data, match, executed.txHash, orderStatus),
    }
  }
  return null
}
