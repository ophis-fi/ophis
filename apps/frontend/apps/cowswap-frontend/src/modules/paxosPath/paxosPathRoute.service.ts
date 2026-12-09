import {
  PAXOS_PATH_ABI,
  PAXOS_PATH_ASSETS,
  PAXOS_PATH_DECIMALS,
  PAXOS_PATH_TOKEN_ABI,
  paxosPathNetwork,
  paxosPathToken,
  type PaxosPathAsset,
} from 'entities/paxosPath'
import { getAddress } from 'viem'

import {
  assertPaxosPathTerms,
  parsePaxosPathFee,
  paxosPathClient,
  paxosPathGet,
  toPaxosPathAmount,
  type PaxosPathQuote,
} from './paxosPath.service'

interface RouteState {
  ids: readonly number[]
  burnsPaused: boolean
  openToAll: boolean
  config: readonly [boolean, number, number, bigint, number]
  outbound: bigint
  mintsPaused: boolean
  inbound: bigint
  /** The destination token: paused, or frozen for the owner, who is always the recipient. */
  tokenPaused: boolean
  frozen: boolean
}

async function readPaxosPathRoute(quote: PaxosPathQuote): Promise<RouteState> {
  const from = paxosPathNetwork(quote.source)
  const to = paxosPathNetwork(quote.destination)
  const { domain } = PAXOS_PATH_ASSETS[quote.asset]
  const source = paxosPathClient(quote.source)
  const target = paxosPathClient(quote.destination)
  const burn = { address: from.messenger, abi: PAXOS_PATH_ABI } as const
  const mint = { address: to.messenger, abi: PAXOS_PATH_ABI } as const
  const token = { address: paxosPathToken(quote.destination, quote.asset), abi: PAXOS_PATH_TOKEN_ABI } as const
  // Each limit at its own network's block and clock: a device clock running ahead would read a
  // later window, and a later block may hold an update newer than that clock.
  const [sent, received] = await Promise.all([source.getBlock(), target.getBlock()])
  const [
    sourceId,
    sourcePath,
    burnsPaused,
    openToAll,
    config,
    outbound,
    targetId,
    targetPath,
    mintsPaused,
    inbound,
    tokenPaused,
    frozen,
  ] = await Promise.all([
    source.getChainId(),
    source.readContract({ ...burn, functionName: 'pathChainId' }),
    source.readContract({ ...burn, functionName: 'burnsPaused' }),
    source.readContract({ ...burn, functionName: 'openToAll' }),
    source.readContract({
      ...burn,
      functionName: 'getOutboundTokenConfig',
      args: [to.pathChainId, paxosPathToken(quote.source, quote.asset)],
    }),
    source.readContract({
      ...burn,
      functionName: 'getRemainingOutbound',
      args: [to.pathChainId, domain, sent.timestamp],
      blockNumber: sent.number,
    }),
    target.getChainId(),
    target.readContract({ ...mint, functionName: 'pathChainId' }),
    target.readContract({ ...mint, functionName: 'mintsPaused' }),
    target.readContract({
      ...mint,
      functionName: 'getRemainingInbound',
      args: [from.pathChainId, domain, received.timestamp],
      blockNumber: received.number,
    }),
    target.readContract({ ...token, functionName: 'paused' }),
    target.readContract({ ...token, functionName: 'isFrozen', args: [quote.owner] }),
  ])
  return {
    ids: [sourceId, sourcePath, targetId, targetPath],
    burnsPaused,
    openToAll,
    config,
    outbound,
    mintsPaused,
    inbound,
    tokenPaused,
    frozen,
  }
}

// Paxos: read the route before every burn. A failed check costs nothing, a
// reverted burn costs gas, and a paused or full route must be refused up front.
export async function assertPaxosPathRoute(quote: PaxosPathQuote): Promise<void> {
  const from = paxosPathNetwork(quote.source)
  const to = paxosPathNetwork(quote.destination)
  const { domain, decimals } = PAXOS_PATH_ASSETS[quote.asset]
  const amount = BigInt(quote.amount)
  const route = await readPaxosPathRoute(quote)
  const [configured, assetDomain, decimalDelta, maximum] = route.config
  const problems: [boolean, string][] = [
    [
      route.ids.join() !== [quote.source, from.pathChainId, quote.destination, to.pathChainId].join(),
      'Paxos PATH network verification failed',
    ],
    [
      !configured || assetDomain !== domain || decimalDelta !== decimals - PAXOS_PATH_DECIMALS,
      `Paxos PATH has no ${quote.asset} route between these networks right now`,
    ],
    [route.burnsPaused, `Paxos has paused transfers from ${from.chain.name}. Try again later.`],
    [!route.openToAll, `Paxos currently restricts who can send from ${from.chain.name}`],
    [route.mintsPaused, `Paxos has paused deliveries to ${to.chain.name}. Try again later.`],
    [route.tokenPaused, `Paxos has paused ${quote.asset} on ${to.chain.name}. Try again later.`],
    // Paxos: a transfer to a recipient frozen on the destination token is neither delivered nor returned.
    [
      route.frozen,
      `This wallet is frozen for ${quote.asset} on ${to.chain.name}. Paxos would neither deliver nor return a transfer there.`,
    ],
    // A maximum of zero means the route has no per-transfer cap.
    [maximum !== 0n && amount > maximum, 'Amount is above the Paxos limit for one transfer on this route'],
    [
      amount > route.outbound || amount > route.inbound,
      'This route has reached its Paxos transfer limit. Try a smaller amount or try again later.',
    ],
  ]
  const problem = problems.find(([failed]) => failed)
  if (problem) throw new Error(problem[1])
}

export async function quotePaxosPath(
  source: number,
  destination: number,
  owner: string,
  tokenAmount: bigint,
  asset: PaxosPathAsset,
): Promise<PaxosPathQuote> {
  const amount = toPaxosPathAmount(tokenAmount, asset)
  const { apiName } = paxosPathNetwork(destination)
  // The fee lookup has no source network: a 200 only proves Paxos delivers this
  // asset to the destination. The route itself is read from the source messenger.
  const fees = await paxosPathGet(`/cross-chain/fees?destination_network=${apiName}&asset=${asset}`)
  if (!fees) throw new Error(`Paxos does not deliver ${asset} to this network`)
  const quote: PaxosPathQuote = {
    asset,
    source,
    destination,
    owner: getAddress(owner),
    amount: amount.toString(),
    fee: parsePaxosPathFee(fees, amount).toString(),
    quotedAt: Date.now(),
  }
  assertPaxosPathTerms(quote)
  await assertPaxosPathRoute(quote)
  return quote
}
