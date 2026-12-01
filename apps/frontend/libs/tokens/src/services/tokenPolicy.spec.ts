import { DAI, NATIVE_CURRENCY_ADDRESS, OTC_MAINNET_ASSETS, USDC_MAINNET, WETH_MAINNET } from '@cowprotocol/common-const'
import {
  AdditionalTargetChainId,
  BTC_CURRENCY_ADDRESS,
  SOL_NATIVE_CURRENCY_ADDRESS,
  SupportedChainId,
} from '@cowprotocol/cow-sdk'
import { Token } from '@cowprotocol/currency'

import {
  assertTradeTokenPolicy,
  getTokenPolicyDecision,
  isTradeAllowedByTokenPolicy,
  TokenPolicyProfile,
} from './tokenPolicy'

const PINNED_OTC_ASSETS = [
  '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
  '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
  '0x6B175474E89094C44Da98b954EedeAC495271d0F',
  '0xdAC17F958D2ee523a2206206994597C13D831ec7',
  '0x68749665FF8D2d112Fa859AA293F07A622782F38',
  '0x45804880De22913dAFE09f4980848ECE6EcbAf78',
  '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf',
  '0x73E0C0d45E048D25Fc26Fa3159b0aA04BfA4Db98',
  '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599',
  '0x1aBaEA1f7C830bD89Acc67eC4af516284b1bC33c',
  '0xB58E61C3098d85632Df34EecfB899A1Ed80921cB',
] as const

describe('Ophis token policy', () => {
  it('preserves valid tokens on established settlement chains', () => {
    expect(
      getTokenPolicyDecision(
        {
          chainId: SupportedChainId.MAINNET,
          address: '0xdAC17F958D2ee523a2206206994597C13D831ec7',
        },
        TokenPolicyProfile.ESTABLISHED_SETTLEMENT,
      ),
    ).toEqual({ allowed: true, reason: 'approved' })
  })

  it.each([1, 10, 56, 100, 137, 4_663, 8_453, 9_745, 42_161, 43_114, 57_073, 59_144])(
    'keeps chain %s available under established settlement',
    (chainId) => {
      expect(
        getTokenPolicyDecision({ chainId, address: WETH_MAINNET.address }, TokenPolicyProfile.ESTABLISHED_SETTLEMENT),
      ).toEqual({
        allowed: true,
        reason: 'approved',
      })
    },
  )

  it.each([NATIVE_CURRENCY_ADDRESS, WETH_MAINNET.address, USDC_MAINNET.address, DAI.address])(
    'allows reviewed Ethereum asset %s under restricted execution',
    (address) => {
      expect(
        getTokenPolicyDecision({ chainId: SupportedChainId.MAINNET, address }, TokenPolicyProfile.RESTRICTED_EXECUTION),
      ).toEqual({ allowed: true, reason: 'approved' })
    },
  )

  it('fails closed for an unreviewed restricted-execution token and chain', () => {
    expect(
      getTokenPolicyDecision(
        {
          chainId: SupportedChainId.MAINNET,
          address: '0xdAC17F958D2ee523a2206206994597C13D831ec7',
        },
        TokenPolicyProfile.RESTRICTED_EXECUTION,
      ),
    ).toEqual({ allowed: false, reason: 'token-not-reviewed' })
    expect(
      getTokenPolicyDecision({ chainId: 10, address: WETH_MAINNET.address }, TokenPolicyProfile.RESTRICTED_EXECUTION),
    ).toEqual({ allowed: false, reason: 'chain-not-reviewed' })
    expect(
      getTokenPolicyDecision(
        { chainId: 999_999, address: WETH_MAINNET.address },
        TokenPolicyProfile.ESTABLISHED_SETTLEMENT,
      ),
    ).toEqual({ allowed: false, reason: 'chain-not-reviewed' })
  })
})

describe('Ophis token policy — OTC escrow profile', () => {
  it('pins the shared constants to the independently reviewed escrow addresses', () => {
    expect(OTC_MAINNET_ASSETS.map(({ token }) => token.address)).toEqual(PINNED_OTC_ASSETS)
  })

  it.each(PINNED_OTC_ASSETS)('allows reviewed Ethereum escrow asset %s under the OTC escrow profile', (address) => {
    expect(
      getTokenPolicyDecision({ chainId: SupportedChainId.MAINNET, address }, TokenPolicyProfile.OTC_ESCROW),
    ).toEqual({ allowed: true, reason: 'approved' })
  })

  it('fails closed for the OTC escrow profile outside its exact allowlist', () => {
    // Native ETH is exposed only through the escrow contract's reviewed WETH
    // convenience functions, so the raw native sentinel is not escrow-approved.
    expect(
      getTokenPolicyDecision(
        { chainId: SupportedChainId.MAINNET, address: NATIVE_CURRENCY_ADDRESS },
        TokenPolicyProfile.OTC_ESCROW,
      ),
    ).toEqual({ allowed: false, reason: 'token-not-reviewed' })
    expect(
      getTokenPolicyDecision(
        { chainId: SupportedChainId.MAINNET, address: '0x6781d5631BFe47432b089e64e3EaB3b6eDd26177' },
        TokenPolicyProfile.OTC_ESCROW,
      ),
    ).toEqual({ allowed: false, reason: 'token-not-reviewed' })
    expect(
      getTokenPolicyDecision({ chainId: 10, address: WETH_MAINNET.address }, TokenPolicyProfile.OTC_ESCROW),
    ).toEqual({ allowed: false, reason: 'chain-not-reviewed' })
  })
})

describe('Ophis token policy — shared input handling', () => {
  it('rejects malformed policy inputs', () => {
    expect(
      getTokenPolicyDecision({ chainId: 1, address: 'not-an-address' }, TokenPolicyProfile.ESTABLISHED_SETTLEMENT),
    ).toEqual({ allowed: false, reason: 'invalid-token' })
    expect(
      getTokenPolicyDecision({ chainId: 0, address: WETH_MAINNET.address }, TokenPolicyProfile.ESTABLISHED_SETTLEMENT),
    ).toEqual({ allowed: false, reason: 'invalid-token' })
  })

  it('blocks signing when either side has not passed policy', () => {
    expect(() =>
      assertTradeTokenPolicy(
        { chainId: 1, address: WETH_MAINNET.address },
        { chainId: 1, address: USDC_MAINNET.address },
        TokenPolicyProfile.RESTRICTED_EXECUTION,
      ),
    ).not.toThrow()

    expect(() =>
      assertTradeTokenPolicy(
        { chainId: 1, address: WETH_MAINNET.address },
        { chainId: 1, address: '0xdAC17F958D2ee523a2206206994597C13D831ec7' },
        TokenPolicyProfile.RESTRICTED_EXECUTION,
      ),
    ).toThrow('token-not-reviewed')
  })
})

describe('non-EVM bridge destinations', () => {
  const solana = { chainId: AdditionalTargetChainId.SOLANA, address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' }
  const bitcoin = { chainId: AdditionalTargetChainId.BITCOIN, address: BTC_CURRENCY_ADDRESS }
  const source = { chainId: 1, address: USDC_MAINNET.address }

  it.each([solana, bitcoin, { ...solana, address: SOL_NATIVE_CURRENCY_ADDRESS }])(
    'allows a valid destination asset under established settlement',
    (destination) => {
      expect(getTokenPolicyDecision(destination, TokenPolicyProfile.ESTABLISHED_SETTLEMENT).allowed).toBe(true)
      expect(() => assertTradeTokenPolicy(source, destination, TokenPolicyProfile.ESTABLISHED_SETTLEMENT)).not.toThrow()
      expect(
        isTradeAllowedByTokenPolicy(
          USDC_MAINNET,
          new Token(destination.chainId, destination.address, 6),
          TokenPolicyProfile.ESTABLISHED_SETTLEMENT,
        ),
      ).toBe(true)
    },
  )

  it.each([
    { ...bitcoin, address: 'coin' },
    { ...bitcoin, address: source.address },
    { ...bitcoin, address: solana.address },
    { ...solana, address: source.address },
    { ...solana, address: 'not-a-mint' },
    { ...solana, address: '' },
    { chainId: 999999, address: solana.address },
  ])('rejects malformed or wrong-chain asset identifiers', (asset) => {
    expect(getTokenPolicyDecision(asset, TokenPolicyProfile.ESTABLISHED_SETTLEMENT).allowed).toBe(false)
  })

  it.each([TokenPolicyProfile.RESTRICTED_EXECUTION, TokenPolicyProfile.OTC_ESCROW])(
    'does not expand the %s policy',
    (profile) => {
      expect(getTokenPolicyDecision(solana, profile).allowed).toBe(false)
      expect(getTokenPolicyDecision(bitcoin, profile).allowed).toBe(false)
    },
  )

  it.each([solana, bitcoin])('rejects a non-EVM source at quote and signing boundaries', (asset) => {
    expect(() => assertTradeTokenPolicy(asset, source, TokenPolicyProfile.ESTABLISHED_SETTLEMENT)).toThrow(
      'unsupported source chain',
    )
    expect(
      isTradeAllowedByTokenPolicy(
        new Token(asset.chainId, asset.address, 6),
        USDC_MAINNET,
        TokenPolicyProfile.ESTABLISHED_SETTLEMENT,
      ),
    ).toBe(false)
  })
})
