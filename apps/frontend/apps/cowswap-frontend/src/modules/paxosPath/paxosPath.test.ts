import { RPC_URLS } from '@cowprotocol/common-const'

import { PAXOS_PATH_ASSETS, PAXOS_PATH_NETWORKS } from 'entities/paxosPath'
import { createPublicClient, type Address } from 'viem'

import live from './fixtures/usdg-arbitrum-robinhood.json'
import {
  assertPaxosPathQuote,
  assertPaxosPathTerms,
  parsePaxosPathDecimal,
  parsePaxosPathFee,
  paxosPathBurnData,
  paxosPathClient,
  paxosPathGet,
  paxosPathReceipt,
  paxosPathTokenAmount,
  toPaxosPathAmount,
  type PaxosPathQuote,
} from './paxosPath.service'
import { assertPaxosPathRoute, quotePaxosPath } from './paxosPathRoute.service'

const owner = live.owner as Address
const quote: PaxosPathQuote = {
  asset: 'USDG',
  source: 42161,
  destination: 4663,
  owner,
  amount: live.amount,
  fee: '20000',
  quotedAt: 1000,
}
const route: Record<string, unknown> = {}
// What each remaining-limit and token read was asked for. Each fake network's clock reads its chain id.
const clocks: Record<string, unknown> = {}

jest.mock('viem', () => ({ ...jest.requireActual('viem'), createPublicClient: jest.fn() }))

beforeEach(() => {
  Object.assign(route, {
    pathChainId: undefined,
    burnsPaused: false,
    openToAll: true,
    mintsPaused: false,
    getOutboundTokenConfig: [true, 3, 0, 50_000_000_000_000n, 1],
    getRemainingOutbound: 50_000_000_000_000n,
    getRemainingInbound: 50_000_000_000_000n,
    paused: false,
    isFrozen: false,
  })
  jest.mocked(createPublicClient).mockImplementation((({ chain }: { chain: { id: number } }) => ({
    getChainId: async () => chain.id,
    getBlock: async () => ({ number: BigInt(chain.id) * 10n, timestamp: BigInt(chain.id) }),
    readContract: async (read: { address: string; functionName: string; args?: unknown[]; blockNumber?: bigint }) => {
      const { functionName, args, blockNumber } = read
      if (functionName.startsWith('getRemaining')) clocks[functionName] = [args?.[2], blockNumber]
      if (['paused', 'isFrozen'].includes(functionName)) clocks[functionName] = [chain.id, read.address, args?.[0]]
      return functionName === 'pathChainId' ? (route.pathChainId ?? (chain.id === 42161 ? 2 : 8)) : route[functionName]
    },
  })) as unknown as typeof createPublicClient)
})

it('reproduces a live Paxos burn byte for byte and derives its receipt from the witness payload', () => {
  expect(paxosPathBurnData(quote)).toBe(live.burnInput)
  expect(paxosPathReceipt(live.witnessPayload as `0x${string}`)).toBe(live.receipt)
  const tampered = live.witnessPayload.replace(/00$/, '01') as `0x${string}`
  expect(paxosPathReceipt(tampered)).not.toBe(live.receipt)
})

it("reads through the app's configured endpoint first, then another provider's keyless one, without retrying", () => {
  const endpoints = (chainId: number): unknown => {
    jest.mocked(createPublicClient).mockClear()
    paxosPathClient(chainId)
    const { chain, transport } = jest.mocked(createPublicClient).mock.calls[0][0]
    const { config, value } = transport({ chain })
    return [config.type, config.retryCount, value?.transports.map((each: { value: { url: string } }) => each.value.url)]
  }
  // On every network: a recovery read, or a claim before expiry, must survive one provider's outage.
  for (const { chain, rpc } of PAXOS_PATH_NETWORKS) {
    const configured = RPC_URLS[chain.id as keyof typeof RPC_URLS]
    expect(endpoints(chain.id)).toEqual(['fallback', 0, [configured, rpc]])
    expect(new URL(rpc).hostname).not.toBe(new URL(configured).hostname)
  }
})

it('carries six decimals only and converts 18-decimal PAXG without rounding', () => {
  expect(toPaxosPathAmount(10_000_000n, 'USDG')).toBe(10_000_000n)
  expect(toPaxosPathAmount(1_500_000_000_000_000_000n, 'PAXG')).toBe(1_500_000n)
  expect(paxosPathTokenAmount('1500000', 'PAXG')).toBe(1_500_000_000_000_000_000n)
  expect(paxosPathTokenAmount('3980000', 'USDG')).toBe(3_980_000n)
  expect(() => toPaxosPathAmount(1_500_000_000_000_000_001n, 'PAXG')).toThrow('at most 6 decimal places')
  expect(() => toPaxosPathAmount(0n, 'USDG')).toThrow('Enter an amount')
})

it('reads Paxos amounts exactly and refuses anything it cannot represent', () => {
  expect(parsePaxosPathDecimal('3.98')).toBe(3_980_000n)
  expect(parsePaxosPathDecimal('0.000005')).toBe(5n)
  expect(parsePaxosPathDecimal('10')).toBe(10_000_000n)
  for (const value of ['0.0000001', '1e3', '-1', '', ' 1', '01', '1.']) {
    expect(() => parsePaxosPathDecimal(value)).toThrow('cannot read')
  }
})

it('quotes the delivery fee, fails closed on a transfer fee and on amounts Paxos will not deliver', () => {
  expect(parsePaxosPathFee({ transfer_fee: '0.00', forwarding_fee: '0.02' }, 3_980_000n)).toBe(20_000n)
  expect(() => parsePaxosPathFee({ transfer_fee: '0.01', forwarding_fee: '0.02' }, 3_980_000n)).toThrow('transfer fee')
  expect(() => parsePaxosPathFee({ transfer_fee: '0.00', forwarding_fee: '0.02' }, 20_000n)).toThrow('too small')
  expect(() => parsePaxosPathFee({ forwarding_fee: '0.02' }, 3_980_000n)).toThrow()
  expect(() => parsePaxosPathFee({}, 3_980_000n)).toThrow()
})

it('rejects terms outside the documented routes and stale quotes', () => {
  expect(() => assertPaxosPathTerms(quote)).not.toThrow()
  expect(() => assertPaxosPathTerms({ ...quote, destination: 42161 })).toThrow('Invalid bridge terms')
  expect(() => assertPaxosPathTerms({ ...quote, destination: 8453 })).toThrow('does not carry USDG')
  expect(() => assertPaxosPathTerms({ ...quote, source: 10 })).toThrow('Unsupported Paxos PATH network')
  expect(() => assertPaxosPathTerms({ ...quote, fee: quote.amount })).toThrow('Invalid bridge terms')
  expect(() => assertPaxosPathTerms({ ...quote, owner: '0x1234' as Address })).toThrow()
  expect(() => assertPaxosPathQuote(quote, 1000 + 60_000)).not.toThrow()
  expect(() => assertPaxosPathQuote(quote, 1000 + 60_001)).toThrow('expired')
  expect(() => assertPaxosPathQuote(quote, 999)).toThrow('expired')
})

it('refuses a paused, unconfigured, restricted or full route before anything is signed', async () => {
  await expect(assertPaxosPathRoute(quote)).resolves.toBeUndefined()
  // Each limit at its own network's block and clock, never the device's. The token checks read
  // the destination token, for the owner, who is the recipient.
  const usdg = PAXOS_PATH_ASSETS.USDG.tokens[4663]
  expect(clocks).toEqual({
    getRemainingOutbound: [42161n, 421610n],
    getRemainingInbound: [4663n, 46630n],
    paused: [4663, usdg, undefined],
    isFrozen: [4663, usdg, owner],
  })
  const cases: [string, unknown, string][] = [
    ['burnsPaused', true, 'paused transfers from Arbitrum One'],
    ['mintsPaused', true, 'paused deliveries to Robinhood Chain'],
    ['paused', true, 'paused USDG on Robinhood Chain'],
    // Paxos neither delivers nor returns a transfer to a recipient frozen on the destination token.
    ['isFrozen', true, 'frozen for USDG on Robinhood Chain'],
    ['openToAll', false, 'restricts who can send'],
    ['getOutboundTokenConfig', [false, 0, 0, 0n, 0], 'no USDG route'],
    ['getOutboundTokenConfig', [true, 4, 0, 0n, 1], 'no USDG route'],
    ['getOutboundTokenConfig', [true, 3, 12, 0n, 1], 'no USDG route'],
    ['getOutboundTokenConfig', [true, 3, 0, 3_979_999n, 1], 'limit for one transfer'],
    ['getRemainingOutbound', 3_979_999n, 'transfer limit'],
    ['getRemainingInbound', 3_979_999n, 'transfer limit'],
    ['pathChainId', 3, 'network verification failed'],
  ]
  for (const [name, value, message] of cases) {
    const previous = route[name]
    route[name] = value
    await expect(assertPaxosPathRoute(quote)).rejects.toThrow(message)
    route[name] = previous
  }
  // No per-transfer cap is reported as zero.
  route.getOutboundTokenConfig = [true, 3, 0, 0n, 1]
  await expect(assertPaxosPathRoute(quote)).resolves.toBeUndefined()
})

it('quotes only when Paxos delivers the asset and the route is open', async () => {
  const fetchMock = jest.fn()
  globalThis.fetch = fetchMock
  fetchMock.mockResolvedValueOnce({
    ok: true,
    status: 200,
    json: async () => ({ transfer_fee: '0.00', forwarding_fee: '0.02' }),
  })
  const result = await quotePaxosPath(42161, 4663, owner.toLowerCase(), 3_980_000n, 'USDG')
  expect(result).toMatchObject({ ...quote, quotedAt: expect.any(Number) })
  expect(fetchMock.mock.calls[0]?.[0]).toBe(
    'https://api.paxos.com/v2/cross-chain/fees?destination_network=ROBINHOOD&asset=USDG',
  )
  expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ credentials: 'omit' })
  fetchMock.mockResolvedValueOnce({ ok: false, status: 404 })
  await expect(quotePaxosPath(42161, 4663, owner, 3_980_000n, 'USDG')).rejects.toThrow('does not deliver USDG')
  fetchMock.mockResolvedValueOnce({ ok: false, status: 429 })
  await expect(paxosPathGet('/cross-chain/fees')).rejects.toThrow('busy')
  fetchMock.mockResolvedValueOnce({ ok: false, status: 503 })
  await expect(paxosPathGet('/cross-chain/fees')).rejects.toThrow('temporarily unavailable')
})
