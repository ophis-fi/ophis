import { OPHIS_PARTNER_FEE_RECIPIENT } from '@cowprotocol/common-const'
import { AdditionalTargetChainId, BTC_CURRENCY_ADDRESS, SupportedChainId } from '@cowprotocol/cow-sdk'
import { BridgeQuoteErrors } from '@cowprotocol/sdk-bridging'

import { utils } from 'ethers'
import jsonStringify from 'json-stringify-deterministic'

import {
  buildNearQuoteHashInput,
  NearQuoteResponse,
  OphisNearIntentsBridgeProvider,
  withOphisNearQuoteParams,
  wrapNearApiWithOphisQuoteParams,
} from './ophisNearIntentsProvider.service'

// Golden fixtures catch server-hash drift. The transitive one-click enums need
// literal casts; field names and non-enum types stay compiler-checked.
type NearQuoteRequest = NearQuoteResponse['quoteRequest']

const QUOTE: NearQuoteResponse['quote'] = {
  depositAddress: '0x3333333333333333333333333333333333333333',
  amountIn: '1000000',
  amountInFormatted: '1.0',
  amountInUsd: '1.00',
  minAmountIn: '1000000',
  amountOut: '998000',
  amountOutFormatted: '0.998',
  amountOutUsd: '0.99',
  minAmountOut: '990000',
  timeEstimate: 47,
}

const QUOTE_REQUEST: NearQuoteRequest = {
  dry: false,
  depositMode: 'SIMPLE' as NearQuoteRequest['depositMode'], // echoed by the server, must NOT be hashed
  swapType: 'FLEX_INPUT' as NearQuoteRequest['swapType'],
  slippageTolerance: 100,
  originAsset: 'nep141:eth.omft.near',
  depositType: 'ORIGIN_CHAIN' as NearQuoteRequest['depositType'],
  destinationAsset: 'nep141:base.omft.near',
  amount: '1000000',
  refundTo: '0x1111111111111111111111111111111111111111',
  refundType: 'ORIGIN_CHAIN' as NearQuoteRequest['refundType'],
  recipient: '0x2222222222222222222222222222222222222222',
  recipientType: 'DESTINATION_CHAIN' as NearQuoteRequest['recipientType'],
  deadline: '2026-08-11T00:00:00.000Z',
  referral: 'ophis',
  appFees: [{ recipient: '0x9999999999999999999999999999999999999999', fee: 10 }], // echoed, must NOT be hashed
}

const TIMESTAMP = '2026-08-11T00:00:01.000Z'

const QUOTE_RESPONSE: NearQuoteResponse = {
  timestamp: TIMESTAMP,
  signature: 'ed25519:test-quote-signature',
  quoteRequest: QUOTE_REQUEST,
  quote: QUOTE,
}

const GOLDEN_HASH = '0x8def106a9752a1760713b5527bc7f4f35ea25321bf781f2f4f5eb60eb64d18f5'
// Signature over keccak256(prefix || version || depositAddress || GOLDEN_HASH)
// by the throwaway key 0x777...7; recovery must yield its address.
const GOLDEN_SIGNATURE =
  '0xa564ff66d3adefc56e36979716f73be166fdeb49a2593f75a0abc7ccf51c041a1292faab94efa77f791fc0060f0ab6adde88d2c4c71003228ab2cb7b5a9cf2aa1b'
const GOLDEN_SIGNER = '0xAe72A48c1a36bd18Af168541c53037965d26e4A8'

// Typed access to the protected api member for mocking/inspection.
class TestableNearProvider extends OphisNearIntentsBridgeProvider {
  get testApi(): OphisNearIntentsBridgeProvider['api'] {
    return this.api
  }

  mockAttestation(signature: string): jest.Mock {
    const mock = jest.fn().mockResolvedValue({ signature })
    this.api.getAttestation = mock as unknown as OphisNearIntentsBridgeProvider['api']['getAttestation']
    return mock
  }
}

describe('ophisNearIntentsProvider', () => {
  describe('buildNearQuoteHashInput', () => {
    const input = buildNearQuoteHashInput(QUOTE, QUOTE_REQUEST, TIMESTAMP)

    it('matches the server-side hash exactly (golden value, verified live 2026-08-11)', () => {
      expect(utils.sha256(utils.toUtf8Bytes(jsonStringify(input)))).toBe(GOLDEN_HASH)
    })

    it('excludes depositMode and appFees from the hashed struct', () => {
      expect('depositMode' in input).toBe(false)
      expect('appFees' in input).toBe(false)
    })
  })

  describe('withOphisNearQuoteParams', () => {
    it('injects ophis referral and the 3 bps Safe appFee', () => {
      const out = withOphisNearQuoteParams<NearQuoteRequest>({ ...QUOTE_REQUEST, referral: 'cow' })

      expect(out.referral).toBe('ophis')
      expect(out.appFees).toEqual([{ recipient: OPHIS_PARTNER_FEE_RECIPIENT, fee: 3 }])
      expect(out.amount).toBe(QUOTE_REQUEST.amount)
    })

    it.each([undefined, 'public', 'basic', 'advanced'])(
      'requires basic confidentiality when the incoming confidentiality is %s',
      (confidentiality) => {
        expect(withOphisNearQuoteParams({ ...QUOTE_REQUEST, confidentiality }).confidentiality).toBe('basic')
      },
    )
  })

  describe('wrapNearApiWithOphisQuoteParams', () => {
    it('rebinds api.getQuote so the underlying call receives the injected params', async () => {
      const response = { ...QUOTE_RESPONSE, quoteRequest: { ...QUOTE_REQUEST, confidentiality: 'basic' } }
      const underlying = jest.fn().mockResolvedValue(response)
      const api = { getQuote: underlying }

      wrapNearApiWithOphisQuoteParams(api)
      const result = await api.getQuote({ ...QUOTE_REQUEST, referral: 'cow' } as never)

      expect(result).toBe(response)
      expect(underlying).toHaveBeenCalledWith(
        expect.objectContaining({
          amount: QUOTE_REQUEST.amount,
          confidentiality: 'basic',
          referral: 'ophis',
          appFees: [{ recipient: OPHIS_PARTNER_FEE_RECIPIENT, fee: 3 }],
        }),
      )
    })

    it('requests the signed BTC asset ID and rejects an unexpected destination', async () => {
      const request = { ...QUOTE_REQUEST, destinationAsset: 'nep141:btc.omft.near' }
      const quoteRequest = { ...request, destinationAsset: '1cs_v1:btc:native:coin', confidentiality: 'basic' }
      const underlying = jest.fn().mockResolvedValue({ ...QUOTE_RESPONSE, quoteRequest })
      const api = { getQuote: underlying }
      wrapNearApiWithOphisQuoteParams(api)

      await api.getQuote(request)
      expect(underlying).toHaveBeenCalledWith(
        expect.objectContaining({ destinationAsset: quoteRequest.destinationAsset, recipient: request.recipient }),
      )
      underlying.mockResolvedValue({ ...QUOTE_RESPONSE, quoteRequest: { ...request, confidentiality: 'basic' } })
      await expect(api.getQuote(request)).rejects.toThrow(BridgeQuoteErrors.INVALID_API_JSON_RESPONSE)
    })

    it('returns only indicative sats from local dry pricing and leaves both wallet addresses out', async () => {
      const request = {
        ...QUOTE_REQUEST,
        refundTo: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        recipient: 'bc1qhvdwusu58tyxqak0khsjye7hxk3ggukvajuylr',
        destinationAsset: 'nep141:btc.omft.near',
        sessionId: 'private-test-session',
      }
      const underlying = jest.fn(async (quoteRequest: NearQuoteRequest) => ({
        ...QUOTE_RESPONSE,
        quoteRequest,
        quote: { ...QUOTE, depositAddress: undefined, withdrawFee: '93' },
      }))
      const api = { getQuote: underlying }
      wrapNearApiWithOphisQuoteParams(api, true)
      const expected = { reason: 'preview', sats: QUOTE.amountOut, seconds: 47, withdrawal: '93' }
      await expect(api.getQuote(request)).rejects.toMatchObject(expected)
      const [sent] = underlying.mock.calls[0]
      expect(sent).toMatchObject({
        dry: true,
        destinationAsset: '1cs_v1:btc:native:coin',
        recipient: BTC_CURRENCY_ADDRESS,
      })
      expect(sent.refundTo).not.toBe(request.refundTo)
      expect(sent).not.toHaveProperty('sessionId')
      expect(sent).not.toHaveProperty('customRecipientMsg')
    })

    it.each([
      { depositAddress: QUOTE.depositAddress },
      { depositMemo: '123' },
      { amountIn: '123' },
      { amountOut: '0' },
      { amountOut: '1.2' },
    ])('rejects invalid dry responses %o', async (override) => {
      const getQuote = jest.fn(async (quoteRequest: NearQuoteRequest) => ({
        ...QUOTE_RESPONSE,
        quoteRequest,
        quote: { ...QUOTE, depositAddress: undefined, ...override },
      }))
      const api = { getQuote }
      wrapNearApiWithOphisQuoteParams(api, true)
      await expect(api.getQuote({ ...QUOTE_REQUEST, destinationAsset: 'nep141:btc.omft.near' })).rejects.toThrow(
        BridgeQuoteErrors.INVALID_API_JSON_RESPONSE,
      )
    })

    it.each([
      [400, 'unavailable'],
      [401, 'authentication'],
    ] as const)('reports BTC quote failure %i without retrying as public', async (status, reason) => {
      const error = Object.assign(new Error('Failed'), { name: 'ApiError', status })
      const underlying = jest.fn().mockRejectedValue(error)
      const api = { getQuote: underlying }
      wrapNearApiWithOphisQuoteParams(api)
      await expect(api.getQuote({ ...QUOTE_REQUEST, destinationAsset: 'nep141:btc.omft.near' })).rejects.toMatchObject({
        reason,
      })
      expect(underlying).toHaveBeenCalledTimes(1)
      expect(underlying).toHaveBeenCalledWith(expect.objectContaining({ dry: false, confidentiality: 'basic' }))
    })

    it('is installed by the provider constructor', () => {
      const provider = new TestableNearProvider({})

      // The wrap replaces getQuote with an own-property function shadowing
      // the prototype implementation; a removed constructor wrap fails here.
      expect(provider.testApi.getQuote).not.toBe(Object.getPrototypeOf(provider.testApi).getQuote)
      expect(Object.prototype.hasOwnProperty.call(provider.testApi, 'getQuote')).toBe(true)
    })

    it.each(['public', 'advanced', undefined] as const)(
      'rejects a response whose confidentiality is %s',
      async (mode) => {
        const underlying = jest.fn().mockResolvedValue({
          ...QUOTE_RESPONSE,
          quoteRequest: { ...QUOTE_REQUEST, confidentiality: mode },
        })
        const api = { getQuote: underlying }
        wrapNearApiWithOphisQuoteParams(api)

        await expect(api.getQuote(QUOTE_REQUEST)).rejects.toThrow(BridgeQuoteErrors.INVALID_API_JSON_RESPONSE)
        expect(underlying).toHaveBeenCalledWith(
          expect.objectContaining({ confidentiality: 'basic', referral: 'ophis' }),
        )

        underlying.mockResolvedValue({
          ...QUOTE_RESPONSE,
          quoteRequest: { ...QUOTE_REQUEST, confidentiality: 'basic' },
        })
        await expect(api.getQuote(QUOTE_REQUEST)).resolves.toHaveProperty('quoteRequest.confidentiality', 'basic')
        underlying.mockRejectedValue(new Error('Unauthorized'))
        await expect(api.getQuote(QUOTE_REQUEST)).rejects.toThrow('Unauthorized')
        expect(underlying).toHaveBeenCalledTimes(3)
      },
    )
  })

  describe('recoverDepositAddress', () => {
    it('computes the corrected hash and recovers the attestation signer', async () => {
      const provider = new TestableNearProvider({})
      const getAttestation = provider.mockAttestation(GOLDEN_SIGNATURE)

      const result = await provider.recoverDepositAddress(QUOTE_RESPONSE)

      expect(getAttestation).toHaveBeenCalledWith({
        quoteHash: GOLDEN_HASH,
        depositAddress: '0x3333333333333333333333333333333333333333',
      })
      expect(result?.address).toBe(GOLDEN_SIGNER)
      expect(result?.quoteHash).toBe(GOLDEN_HASH)
    })

    it('returns null when the deposit address is missing', async () => {
      const provider = new TestableNearProvider({})

      const result = await provider.recoverDepositAddress({
        ...QUOTE_RESPONSE,
        quote: { ...QUOTE, depositAddress: undefined },
      })

      expect(result).toBeNull()
    })
  })
})

type NearToken = Awaited<ReturnType<TestableNearProvider['testApi']['getTokens']>>[number]
const NATIVE_BTC: NearToken = {
  assetId: 'nep141:btc.omft.near',
  blockchain: 'btc' as NearToken['blockchain'],
  symbol: 'BTC',
  decimals: 8,
  price: 1,
  priceUpdatedAt: '2026-09-09T00:00:00.000Z',
}
const OMNI_BTC: NearToken = {
  ...NATIVE_BTC,
  assetId: '1cs_v1:btc:native:coin',
  symbol: 'BTC(OMNI)',
  contractAddress: 'coin',
}
const SOLANA_USDC: NearToken = {
  ...NATIVE_BTC,
  assetId: 'nep141:sol-5ce3bf3a31af18be40ba30f721101b4341690186.omft.near',
  blockchain: 'sol' as NearToken['blockchain'],
  symbol: 'USDC',
  decimals: 6,
  contractAddress: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
}

describe('NEAR destination tokens', () => {
  it('keeps a destination off the picker when NEAR has no source network', async () => {
    const provider = new TestableNearProvider({})
    const tokens = jest.spyOn(provider.testApi, 'getTokens')
    expect(
      await provider.getBuyTokens({ sellChainId: 5042 as SupportedChainId, buyChainId: SupportedChainId.BASE }),
    ).toEqual({ tokens: [], isRouteAvailable: false })
    expect(tokens).not.toHaveBeenCalled()
  })

  it('offers one native BTC when both IDs have no contract address', async () => {
    const provider = new TestableNearProvider({})
    const btc = { ...OMNI_BTC, contractAddress: undefined }
    jest.spyOn(provider.testApi, 'getTokens').mockResolvedValue([NATIVE_BTC, SOLANA_USDC, btc])

    const result = await provider.getBuyTokens({
      sellChainId: SupportedChainId.MAINNET,
      buyChainId: AdditionalTargetChainId.BITCOIN,
    })

    expect(result.isRouteAvailable).toBe(true)
    expect(result.tokens).toEqual([expect.objectContaining({ symbol: 'BTC', address: BTC_CURRENCY_ADDRESS })])
  })

  it('does not advertise a Bitcoin route when only the unsupported placeholder exists', async () => {
    const provider = new TestableNearProvider({})
    jest.spyOn(provider.testApi, 'getTokens').mockResolvedValue([OMNI_BTC])

    expect(
      await provider.getBuyTokens({
        sellChainId: SupportedChainId.MAINNET,
        buyChainId: AdditionalTargetChainId.BITCOIN,
      }),
    ).toEqual({ tokens: [], isRouteAvailable: false })
  })

  it('preserves provider-supported Solana tokens and their case-sensitive mint addresses', async () => {
    const provider = new TestableNearProvider({})
    jest.spyOn(provider.testApi, 'getTokens').mockResolvedValue([NATIVE_BTC, SOLANA_USDC])

    const result = await provider.getBuyTokens({
      sellChainId: SupportedChainId.MAINNET,
      buyChainId: AdditionalTargetChainId.SOLANA,
    })

    expect(result.isRouteAvailable).toBe(true)
    expect(result.tokens).toEqual([
      expect.objectContaining({
        symbol: 'USDC',
        address: SOLANA_USDC.contractAddress,
        decimals: 6,
        logoUrl: '/logos/token-usdc.png',
      }),
    ])
  })
})
