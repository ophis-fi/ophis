import { ARC_CHAIN_ID, USDC_INK, USDC_LINEA } from '@cowprotocol/common-const'
import { bitcoin, type ChainInfo } from '@cowprotocol/cow-sdk'

import { renderHook } from '@testing-library/react'
import { cctpToken, useIsCctpEnabled } from 'entities/cctp'

import { useBridgeSupportedNetwork, useBridgeSupportedNetworks } from './useBridgeSupportedNetworks'
import { useBridgeSupportedTokens } from './useBridgeSupportedTokens'

jest.mock('common/hooks/useDirectSwapRoutes', () => ({ useDirectSwapRoutes: () => true }))
jest.mock('entities/cctp/useIsCctpEnabled', () => ({ useIsCctpEnabled: jest.fn(() => true) }))

jest.mock('@cowprotocol/common-hooks', () => ({ useIsBridgingEnabled: () => true }))
jest.mock('common/constants/featureFlags', () => ({ CCTP_ENABLED: true }))
jest.mock('./useBridgeProvidersIds', () => ({ useBridgeProvidersIds: () => [] }))
jest.mock('tradingSdk/bridgingSdk', () => ({ bridgingSdk: { getBuyTokens: () => new Promise(() => {}) } }))
const mockTokens = {
  '0x7de283100d916cfc7822a7664bcd7e9371e78d32': {
    chainId: 5042,
    address: '0x7de283100d916cfc7822a7664bcd7e9371e78d32',
    decimals: 8,
    symbol: 'STALE',
    name: 'Tesla (Ondo Tokenized)',
    logoURI: '/logos/token-tslaon.png',
  },
  '0x171a4217b86a807a64eb94757db6849fb4bdbaa0': {
    chainId: 1,
    address: '0x171a4217b86a807a64eb94757db6849fb4bdbaa0',
    decimals: 18,
    symbol: 'FAKE',
    logoURI: '/btc.png',
  },
}
jest.mock('@cowprotocol/tokens', () => ({ useTokensByAddressMapForChain: () => mockTokens }))
const mockResponse: { data?: ChainInfo[]; isLoading: boolean } = { data: undefined, isLoading: true }
jest.mock('swr', () => ({ __esModule: true, default: () => mockResponse }))

it('publishes CCTP before generic discovery completes, preserving canonical identity and stable token objects', () => {
  const params = { sellChainId: 1, buyChainId: ARC_CHAIN_ID, sellTokenAddress: cctpToken(1, 'cirBTC') }
  const { result, rerender } = renderHook(() => useBridgeSupportedTokens(params))
  const data = result.current.data
  // Partial CCTP results are usable, but must not invalidate a saved provider
  // token until provider discovery has finished.
  expect(result.current.isLoading).toBe(true)
  expect(data?.tokens).toHaveLength(1)
  expect(data?.tokens[0]).toMatchObject({ chainId: 5042, decimals: 8, symbol: 'cirBTC', logoURI: '/btc.png' })
  rerender()
  expect(result.current.data).toBe(data)
  expect(result.current.data?.tokens[0]).toBe(data?.tokens[0])
})

it('uses catalog display metadata for bridge assets without replacing their registry identity', () => {
  const params = { sellChainId: 1, buyChainId: 5042, sellTokenAddress: cctpToken(1, 'TSLAon') }
  const { result } = renderHook(() => useBridgeSupportedTokens(params))
  expect(result.current.data?.tokens[0]).toMatchObject({
    chainId: 5042,
    address: cctpToken(5042, 'TSLAon'),
    decimals: 18,
    symbol: 'TSLAon',
    name: 'Tesla (Ondo Tokenized)',
    logoURI: '/logos/token-tslaon.png',
  })
})

it('does not advertise CCTP-only tokens on surfaces that cannot execute them', () => {
  jest.mocked(useIsCctpEnabled).mockReturnValue(false)
  const { result } = renderHook(() => useBridgeSupportedTokens({ sellChainId: 1, buyChainId: ARC_CHAIN_ID }))
  expect(result.current.data).toBeUndefined()
})

it('keeps retired Unichain receipt metadata without advertising new routes', () => {
  jest.mocked(useIsCctpEnabled).mockReturnValue(true)
  const { result } = renderHook(() => ({
    receipt: useBridgeSupportedNetwork(130),
    networks: useBridgeSupportedNetworks().data,
  }))
  expect(result.current.receipt).toMatchObject({
    id: 130,
    label: 'Unichain',
    isDeprecated: true,
    blockExplorer: { url: 'https://uniscan.xyz' },
  })
  expect(result.current.networks?.some(({ id }) => id === 130)).toBe(false)
})

it('keeps the Bitcoin receipt explorer consistent when the bridge advertises its own default', () => {
  const advertised = jest.replaceProperty(mockResponse, 'data', [bitcoin])
  try {
    const { result } = renderHook(() => useBridgeSupportedNetwork(bitcoin.id))
    expect(result.current?.blockExplorer).toEqual({ name: 'mempool.space', url: 'https://mempool.space' })
  } finally {
    advertised.restore()
  }
})

it.each([USDC_INK, USDC_LINEA])('offers native Bitcoin only for native USDC on $chainId', (token) => {
  const params = { sellChainId: token.chainId, buyChainId: bitcoin.id, sellTokenAddress: token.address }
  const { result, rerender } = renderHook(useBridgeSupportedTokens, { initialProps: params })
  expect(result.current.data?.tokens.map((t) => t.address)).toEqual([bitcoin.nativeCurrency.address])
  rerender({ ...params, sellTokenAddress: '0x1111111111111111111111111111111111111111' })
  expect(result.current.data?.isRouteAvailable).toBeFalsy()
})
