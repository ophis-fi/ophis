import { renderHook } from '@testing-library/react'
import { CCTP_NETWORKS, hasWalletBridgeRoute } from 'entities/cctp'
import { hasPaxosPathRoute, PAXOS_PATH_ASSETS } from 'entities/paxosPath'

import { useBridgeSupportedNetworks } from './useBridgeSupportedNetworks'
import { useBridgeSupportedTokens } from './useBridgeSupportedTokens'

let mockPaxosPath = true
let mockListed: Record<string, object> = {}
jest.mock('common/hooks/useDirectSwapRoutes', () => ({ useDirectSwapRoutes: () => true }))
jest.mock('entities/cctp/useIsCctpEnabled', () => ({ useIsCctpEnabled: () => true }))
jest.mock('@cowprotocol/common-hooks', () => ({ useIsBridgingEnabled: () => true }))
jest.mock('common/constants/featureFlags', () => ({
  CCTP_ENABLED: true,
  get PAXOS_PATH_ENABLED() {
    return mockPaxosPath
  },
}))
jest.mock('./useBridgeProvidersIds', () => ({ useBridgeProvidersIds: () => [] }))
jest.mock('tradingSdk/bridgingSdk', () => ({ bridgingSdk: { getBuyTokens: () => new Promise(() => {}) } }))
jest.mock('@cowprotocol/tokens', () => ({ useTokensByAddressMapForChain: () => mockListed }))
jest.mock('swr', () => ({ __esModule: true, default: () => ({ data: undefined, isLoading: true }) }))

const ARBITRUM = 42161
const INK = 57073
const ROBINHOOD = 4663
const usdg = PAXOS_PATH_ASSETS.USDG.tokens
const paxg = PAXOS_PATH_ASSETS.PAXG.tokens
const networks = (): number[] =>
  renderHook(() => useBridgeSupportedNetworks()).result.current.data?.map(({ id }) => id) ?? []
const buyTokens = (
  sellChainId: number,
  buyChainId: number,
  sellTokenAddress?: string,
): ReturnType<typeof useBridgeSupportedTokens>['data'] =>
  renderHook(() => useBridgeSupportedTokens({ sellChainId, buyChainId, sellTokenAddress })).result.current.data

beforeEach(() => {
  mockPaxosPath = true
  mockListed = {}
})

it('adds the Paxos PATH networks to the bridge list, each once, only while the feature is on', () => {
  const circle = CCTP_NETWORKS.map(({ chain }) => chain.id)
  const all = networks()
  expect(new Set(all).size).toBe(all.length)
  expect([...all].sort()).toEqual([...new Set([...circle, 1, ARBITRUM, 8453, INK, ROBINHOOD])].sort())
  expect(hasWalletBridgeRoute(ARBITRUM, ROBINHOOD)).toBe(true)
  expect(hasWalletBridgeRoute(INK, ROBINHOOD)).toBe(true)
  // PAXG is not issued on Arbitrum One or Ink, and USDG is not issued on Base.
  expect(hasPaxosPathRoute(8453, ARBITRUM)).toBe(false)
  expect(hasPaxosPathRoute(8453, INK)).toBe(false)
  expect(hasPaxosPathRoute(ROBINHOOD, ROBINHOOD)).toBe(false)

  mockPaxosPath = false
  expect(networks().sort()).toEqual([...circle].sort())
  expect(hasWalletBridgeRoute(INK, ROBINHOOD)).toBe(false)
})

it('offers the same asset on the destination, with the bundled name and logo until a token list names it', () => {
  const data = buyTokens(ARBITRUM, ROBINHOOD, usdg[ARBITRUM])
  expect(data?.isRouteAvailable).toBe(true)
  expect(data?.tokens).toHaveLength(1)
  expect(data?.tokens[0]).toMatchObject({
    chainId: ROBINHOOD,
    address: usdg[ROBINHOOD],
    decimals: 6,
    symbol: 'USDG',
    name: 'Global Dollar',
    logoURI: PAXOS_PATH_ASSETS.USDG.logo,
  })
  expect(buyTokens(8453, ROBINHOOD, paxg[8453])?.tokens[0]).toMatchObject({
    chainId: ROBINHOOD,
    address: paxg[ROBINHOOD],
    decimals: 18,
    symbol: 'PAXG',
    name: 'Paxos Gold',
    logoURI: '/logos/token-paxg.png',
  })
  // Without a sell token, both assets carried between the two networks are offered.
  expect(buyTokens(1, ROBINHOOD)?.tokens.map(({ symbol }) => symbol)).toEqual(['USDG', 'PAXG'])

  mockListed = { [String(paxg[ROBINHOOD]).toLowerCase()]: { name: 'Listed Gold', logoURI: '/listed.png' } }
  expect(buyTokens(8453, ROBINHOOD, paxg[8453])?.tokens[0]).toMatchObject({
    address: paxg[ROBINHOOD],
    decimals: 18,
    symbol: 'PAXG',
    name: 'Listed Gold',
    logoURI: '/listed.png',
  })
})

it('never offers a Paxos destination for another sell token, another asset or a network Paxos does not serve', () => {
  // USDC on Arbitrum One.
  expect(buyTokens(ARBITRUM, ROBINHOOD, '0xaf88d065e77c8cC2239327C5EDb3A432268e5831')).toBeUndefined()
  expect(buyTokens(8453, ARBITRUM, paxg[8453])).toBeUndefined()
  expect(buyTokens(ARBITRUM, ARBITRUM, usdg[ARBITRUM])).toBeUndefined()
  expect(buyTokens(ARBITRUM, 10, usdg[ARBITRUM])).toBeUndefined()
  mockPaxosPath = false
  expect(buyTokens(ARBITRUM, ROBINHOOD, usdg[ARBITRUM])).toBeUndefined()
})
