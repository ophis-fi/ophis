import { TokenWithLogo } from '@cowprotocol/common-const'
import { type TargetChainId } from '@cowprotocol/cow-sdk'

import { PAXOS_PATH_ASSETS, PAXOS_PATH_NETWORKS, type PaxosPathAsset } from './paxosPath.const'
import {
  hasPaxosPathRoute,
  paxosPathBridgeChainIds,
  paxosPathBuyTokens,
  paxosPathRouteAsset,
} from './paxosPathRouting.utils'

let mockEnabled = true
let mockFramed = false
let mockWidget = false
jest.mock('common/constants/featureFlags', () => ({
  get PAXOS_PATH_ENABLED() {
    return mockEnabled
  },
}))
jest.mock('@cowprotocol/common-utils', () => ({
  ...jest.requireActual('@cowprotocol/common-utils'),
  isIframe: () => mockFramed,
  isInjectedWidget: () => mockWidget,
}))

const token = (chainId: number, asset: PaxosPathAsset): TokenWithLogo =>
  TokenWithLogo.fromToken({
    chainId,
    address: PAXOS_PATH_ASSETS[asset].tokens[chainId] ?? '',
    decimals: PAXOS_PATH_ASSETS[asset].decimals,
    symbol: asset,
    name: asset,
  })

beforeEach(() => {
  mockEnabled = true
  mockFramed = false
  mockWidget = false
})

it('routes each asset only between networks where Paxos issues it', () => {
  const ids = PAXOS_PATH_NETWORKS.map(({ chain }) => chain.id)
  const routes = ids.flatMap((source) =>
    ids
      .filter((destination) => hasPaxosPathRoute(source, destination))
      .map((destination) => `${source}>${destination}`),
  )
  // USDG: Ethereum, Arbitrum, Ink, Robinhood. PAXG: Ethereum, Base, Robinhood. Base has no USDG.
  expect(routes.sort()).toEqual(
    [
      ...['1>42161', '1>57073', '1>4663', '42161>1', '42161>57073', '42161>4663'],
      ...['57073>1', '57073>42161', '57073>4663', '4663>1', '4663>42161', '4663>57073'],
      ...['1>8453', '8453>1', '8453>4663', '4663>8453'],
    ].sort(),
  )
  expect(hasPaxosPathRoute(1, 1)).toBe(false)
  expect(hasPaxosPathRoute(8453, 42161)).toBe(false)
  expect(hasPaxosPathRoute(1, 5042)).toBe(false)
})

it('matches a pair only by the documented token contracts and decimals', () => {
  expect(paxosPathRouteAsset(token(1, 'USDG'), token(42161, 'USDG'))).toBe('USDG')
  expect(paxosPathRouteAsset(token(8453, 'PAXG'), token(4663, 'PAXG'))).toBe('PAXG')
  expect(paxosPathRouteAsset(token(1, 'USDG'), token(4663, 'PAXG'))).toBeUndefined()
  expect(paxosPathRouteAsset(token(1, 'USDG'), token(1, 'USDG'))).toBeUndefined()
  const spoof = TokenWithLogo.fromToken({ ...token(42161, 'USDG'), decimals: 18, symbol: 'USDG', name: 'USDG' })
  expect(paxosPathRouteAsset(token(1, 'USDG'), spoof)).toBeUndefined()
  const wrongChain = TokenWithLogo.fromToken({ ...token(1, 'USDG'), chainId: 42161, symbol: 'USDG', name: 'USDG' })
  expect(paxosPathRouteAsset(token(1, 'USDG'), wrongChain)).toBeUndefined()
})

it('offers the destination token only for the matching sell token', () => {
  const usdg = PAXOS_PATH_ASSETS.USDG.tokens
  // Robinhood Chain is an Ophis network that the SDK's chain type does not list.
  const robinhood = 4663 as TargetChainId
  expect(paxosPathBuyTokens({ sellChainId: 1, buyChainId: robinhood }).map((item) => item.symbol)).toEqual([
    'USDG',
    'PAXG',
  ])
  const [buy] = paxosPathBuyTokens({ sellChainId: 1, buyChainId: 57073, sellTokenAddress: usdg[1] })
  expect(buy).toMatchObject({ chainId: 57073, address: usdg[57073], decimals: 6, symbol: 'USDG' })
  expect(buy?.logoURI).toBeTruthy()
  expect(
    paxosPathBuyTokens({
      sellChainId: 1,
      buyChainId: 57073,
      sellTokenAddress: '0x0000000000000000000000000000000000000001',
    }),
  ).toEqual([])
  expect(paxosPathBuyTokens(undefined)).toEqual([])
})

it('discovers the same PATH networks inside the swap widget', () => {
  mockFramed = true
  mockWidget = true
  expect(paxosPathBridgeChainIds()).toHaveLength(PAXOS_PATH_NETWORKS.length)
  expect(hasPaxosPathRoute(1, 42161)).toBe(true)
})

it('advertises nothing while the feature is off or outside the swap widget in a frame', () => {
  expect(paxosPathBridgeChainIds()).toHaveLength(PAXOS_PATH_NETWORKS.length)
  for (const [enabled, framed] of [
    [false, false],
    [true, true],
  ]) {
    mockEnabled = enabled
    mockFramed = framed
    expect(hasPaxosPathRoute(1, 42161)).toBe(false)
    expect(paxosPathRouteAsset(token(1, 'USDG'), token(42161, 'USDG'))).toBeUndefined()
    expect(paxosPathBuyTokens({ sellChainId: 1, buyChainId: 42161 })).toEqual([])
    expect(paxosPathBridgeChainIds()).toEqual([])
  }
})
