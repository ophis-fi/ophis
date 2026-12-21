import {
  OPHIS_PARTNER_FEE_RECIPIENT,
  HYPERCORE_CHAIN_ID,
  registerOphisNearIntentsNetworks,
} from '@cowprotocol/common-const'
import { isHypercoreTokenId } from '@cowprotocol/common-utils'
import { AdditionalTargetChainId, bitcoin, BTC_CURRENCY_ADDRESS } from '@cowprotocol/cow-sdk'
import { BridgeProviderQuoteError, BridgeQuoteErrors, NearIntentsBridgeProvider } from '@cowprotocol/sdk-bridging'

import { QuoteRequest } from '@defuse-protocol/one-click-sdk-typescript'
import { utils } from 'ethers'
import jsonStringify from 'json-stringify-deterministic'
import { z } from 'zod'

import { BitcoinQuoteIssue } from './bitcoinQuoteIssue'
import { getBridgeTokenLogo } from './bridgeTokenLogo.utils'

/**
 * Ophis NEAR Intents provider. Two jobs:
 *
 * 1. FIX QUOTING: sdk-bridging 4.0.2 hashes `depositMode` into the attested
 *    quote hash, but the 1-Click server dropped that field from ITS hash
 *    (upstream hit the same break and fixed it in sdk 4.2.2 — merge
 *    3146730583, "fix near bridging #7716"). Result: every NEAR quote on the
 *    pinned SDK fails recoverDepositAddress and throws
 *    QUOTE_DOES_NOT_MATCH_DEPOSIT_ADDRESS. The override below rebuilds the
 *    hash without `depositMode` — verified live against /v0/attestation
 *    (2026-08-11): the recovered signer matches the attestor again.
 *    ⚠️ This struct tracks NEAR's server-side hash. If NEAR quoting ever dies
 *    app-wide with QUOTE_DOES_NOT_MATCH_DEPOSIT_ADDRESS, suspect another
 *    server-side field change FIRST (it has happened twice now).
 *
 * 2. MONETIZE + ATTRIBUTE: injects `referral: "ophis"` (the stock SDK
 *    hardcodes "cow") and a 3 bps `appFees` entry paid to the partner-fee
 *    Safe. 1-Click accepts an EVM recipient directly, and the server excludes
 *    appFees from the attested hash (both verified live 2026-08-11), so the
 *    fee cannot break attestation. 3 bps matches the integrator fee Ophis
 *    charged on the other bridge lane (the Bungee proxy, retired 2026-09-10),
 *    keeping the best-quote comparison between providers honest.
 */

const OPHIS_NEAR_REFERRAL = 'ophis'
const NEAR_NATIVE_BTC_ASSET_ID = '1cs_v1:btc:native:coin'

export function isNearNativeBtc(token: {
  assetId: string
  blockchain: string
  decimals: number
  contractAddress?: string
}): boolean {
  return (
    token.blockchain === 'btc' &&
    token.assetId === NEAR_NATIVE_BTC_ASSET_ID &&
    !token.contractAddress &&
    token.decimals === bitcoin.nativeCurrency.decimals
  )
}

// Requested Ophis integrator fee. NEAR's authenticated/keyless provider fees
// and partner sharing rules are applied server-side; use the net quote output.
const OPHIS_NEAR_APP_FEES = [{ recipient: OPHIS_PARTNER_FEE_RECIPIENT, fee: 3 }]

// Attestation message constants (not exported by sdk-bridging; mirrored from
// its dist). The base class validates the recovered signer against its own
// private attestor constant (0x0073DD…2790) after this override returns.
const ATTESTATION_PREFIX = '0x0a773570'
const ATTESTATION_VERSION_BYTE = '0x00'

export type NearQuoteResponse = Parameters<NearIntentsBridgeProvider['recoverDepositAddress']>[0]

/**
 * The exact object the 1-Click server hashes for deposit-address attestation
 * (sha256 over json-stable-stringify of this). Mirrors sdk-bridging >=4.2.2:
 * NO `depositMode`, NO `appFees` — both deliberately absent from the server's
 * hash. Key order does not matter (stable stringify sorts).
 */
export function buildNearQuoteHashInput(
  quote: NearQuoteResponse['quote'],
  quoteRequest: NearQuoteResponse['quoteRequest'],
  timestamp: NearQuoteResponse['timestamp'],
): Record<string, unknown> {
  return {
    dry: false,
    swapType: quoteRequest.swapType,
    slippageTolerance: quoteRequest.slippageTolerance,
    originAsset: quoteRequest.originAsset,
    depositType: quoteRequest.depositType,
    destinationAsset: quoteRequest.destinationAsset,
    amount: quoteRequest.amount,
    refundTo: quoteRequest.refundTo,
    refundType: quoteRequest.refundType,
    recipient: quoteRequest.recipient,
    recipientType: quoteRequest.recipientType,
    deadline: quoteRequest.deadline,
    quoteWaitingTimeMs: quoteRequest.quoteWaitingTimeMs ? quoteRequest.quoteWaitingTimeMs : undefined,
    referral: quoteRequest.referral ? quoteRequest.referral : undefined,
    virtualChainRecipient: quoteRequest.virtualChainRecipient ? quoteRequest.virtualChainRecipient : undefined,
    virtualChainRefundRecipient: quoteRequest.virtualChainRefundRecipient
      ? quoteRequest.virtualChainRefundRecipient
      : undefined,
    customRecipientMsg: undefined,
    sessionId: undefined,
    connectedWallets: undefined,
    amountIn: quote.amountIn,
    amountInFormatted: quote.amountInFormatted,
    amountInUsd: quote.amountInUsd,
    minAmountIn: quote.minAmountIn,
    amountOut: quote.amountOut,
    amountOutFormatted: quote.amountOutFormatted,
    amountOutUsd: quote.amountOutUsd,
    minAmountOut: quote.minAmountOut,
    timestamp,
  }
}

/**
 * Pure request augmentation, split out for testability: adds Ophis referral
 * attribution and the integrator appFees to a 1-Click quote request.
 */
export function withOphisNearQuoteParams<T extends object>(request: T): T {
  return {
    ...request,
    referral: OPHIS_NEAR_REFERRAL,
    appFees: OPHIS_NEAR_APP_FEES,
    // Require confidential quotes explicitly while the provider still accepts public execution.
    confidentiality: QuoteRequest.confidentiality.BASIC,
  }
}

type NearQuoteRequest = NearQuoteResponse['quoteRequest']
type GetNearQuote = (request: NearQuoteRequest) => Promise<NearQuoteResponse>

const previewResponse = z.object({
  quoteRequest: z.object({
    dry: z.literal(true),
    originAsset: z.string(),
    destinationAsset: z.string(),
    amount: z.string(),
    confidentiality: z.string().optional(),
  }),
  quote: z.object({
    depositAddress: z.nullish(z.never()),
    depositMemo: z.nullish(z.never()),
    amountIn: z.string(),
    amountOut: z.string().regex(/^[1-9]\d{0,15}$/),
    timeEstimate: z.number().nonnegative(),
    withdrawFee: z
      .string()
      .regex(/^\d{1,27}$/)
      .nullish(),
  }),
})

export function readBitcoinPreview(
  request: Pick<QuoteRequest, 'originAsset' | 'destinationAsset' | 'amount' | 'confidentiality'>,
  response: unknown,
): { amountOut: string; timeEstimate: number; withdrawFee?: string } {
  const result = previewResponse.safeParse(response)
  if (!result.success) throw new BridgeProviderQuoteError(BridgeQuoteErrors.INVALID_API_JSON_RESPONSE)
  const { quoteRequest: echo, quote } = result.data
  if (
    echo.originAsset !== request.originAsset ||
    echo.destinationAsset !== request.destinationAsset ||
    echo.amount !== request.amount ||
    quote.amountIn !== request.amount ||
    (request.confidentiality && echo.confidentiality !== request.confidentiality)
  )
    throw new BridgeProviderQuoteError(BridgeQuoteErrors.INVALID_API_JSON_RESPONSE)
  return { amountOut: quote.amountOut, timeEstimate: quote.timeEstimate, withdrawFee: quote.withdrawFee ?? undefined }
}

// Price previews only. Never copy wallet addresses, account metadata or a session into a public request.
async function previewBitcoin(getQuote: GetNearQuote, request: NearQuoteRequest): Promise<never> {
  const { originAsset, amount, slippageTolerance, deadline, swapType, depositType, refundType, recipientType } = request
  const dry = {
    dry: true,
    ...(process.env.REACT_APP_NEAR_API_KEY ? { confidentiality: QuoteRequest.confidentiality.BASIC } : {}),
    originAsset,
    amount,
    slippageTolerance,
    deadline,
    swapType,
    depositType,
    refundType,
    recipientType,
    destinationAsset: NEAR_NATIVE_BTC_ASSET_ID,
    recipient: BTC_CURRENCY_ADDRESS,
    refundTo: '0x1111111111111111111111111111111111111111',
    referral: OPHIS_NEAR_REFERRAL,
    appFees: OPHIS_NEAR_APP_FEES,
  }
  const quote = readBitcoinPreview(dry, await getQuote(dry))
  throw new BitcoinQuoteIssue('preview', quote.amountOut, quote.timeEstimate, quote.withdrawFee)
}

async function bitcoinQuote(
  getQuote: GetNearQuote,
  request: NearQuoteRequest,
  preview: boolean,
): Promise<NearQuoteResponse> {
  try {
    if (preview) return await previewBitcoin(getQuote, request)
    return await getQuote(withOphisNearQuoteParams(request))
  } catch (error) {
    // The bridge SDK bundles a different version of the 1Click error class.
    if (error instanceof Error && 'status' in error) {
      if (error.status === 401) throw new BitcoinQuoteIssue('authentication')
      if (error.status === 400) throw new BitcoinQuoteIssue('unavailable')
    }
    throw error
  }
}

/**
 * Rebinds api.getQuote so every outgoing 1-Click quote request carries the
 * Ophis referral + appFees. Split out so the wrapping mechanics are testable
 * against a fake api (the constructor is the single untested line).
 */
export function wrapNearApiWithOphisQuoteParams(
  api: { getQuote: GetNearQuote },
  preview = false,
  previewOnly = false,
): void {
  const originalGetQuote = api.getQuote.bind(api)
  api.getQuote = async (request) => {
    // 1Click echoes the legacy BTC ID but signs the current ID. Request the signed ID up front.
    const destinationAsset =
      request.destinationAsset === 'nep141:btc.omft.near' ? NEAR_NATIVE_BTC_ASSET_ID : request.destinationAsset
    if (previewOnly && destinationAsset !== NEAR_NATIVE_BTC_ASSET_ID) throw new BitcoinQuoteIssue('unavailable')
    const response =
      destinationAsset === NEAR_NATIVE_BTC_ASSET_ID
        ? await bitcoinQuote(originalGetQuote, { ...request, destinationAsset }, preview || previewOnly)
        : await originalGetQuote(withOphisNearQuoteParams(request))
    const echoedRequest = response.quoteRequest as NearQuoteResponse['quoteRequest'] & { confidentiality?: string }
    if (
      echoedRequest?.confidentiality !== QuoteRequest.confidentiality.BASIC ||
      echoedRequest.destinationAsset !== destinationAsset
    ) {
      throw new BridgeProviderQuoteError(BridgeQuoteErrors.INVALID_API_JSON_RESPONSE)
    }
    return response
  }
}

export class OphisNearIntentsBridgeProvider extends NearIntentsBridgeProvider {
  constructor(options?: ConstructorParameters<typeof NearIntentsBridgeProvider>[0], previewOnly = false) {
    super(options)
    const preview = !options?.apiKey && ['127.0.0.1', 'localhost', '[::1]'].includes(globalThis.location?.hostname)
    wrapNearApiWithOphisQuoteParams(this.api, preview, previewOnly)
    // Idempotent: the provider cannot exist with the Ophis destinations unregistered
    // (a consumer that never imports bridgingSdk.ts would otherwise get no tokens).
    registerOphisNearIntentsNetworks()
  }

  async getBuyTokens(
    params: Parameters<NearIntentsBridgeProvider['getBuyTokens']>[0],
  ): ReturnType<NearIntentsBridgeProvider['getBuyTokens']> {
    if (params.sellChainId !== undefined && !(await this.getNetworks()).some(({ id }) => id === params.sellChainId)) {
      return { tokens: [], isRouteAvailable: false }
    }
    if (params.buyChainId === AdditionalTargetChainId.BITCOIN) {
      // The SDK drops asset IDs and maps both Bitcoin listings to the same address.
      const isRouteAvailable = (await this.api.getTokens()).some(isNearNativeBtc)
      return { tokens: isRouteAvailable ? [bitcoin.nativeCurrency] : [], isRouteAvailable }
    }
    const response = await super.getBuyTokens(params)
    const result = {
      ...response,
      tokens: response.tokens.map((token) => ({
        ...token,
        logoUrl: token.logoUrl || getBridgeTokenLogo(token.chainId, token.address),
      })),
    }
    if ((params.buyChainId as number) === HYPERCORE_CHAIN_ID) {
      // NEAR lists Hypercore USDC twice (the HIP-1 spot id and an erc20
      // mirror). Only the HIP-1 asset is the account balance a user expects.
      const tokens = result.tokens.filter((token) => isHypercoreTokenId(token.address))
      return { tokens, isRouteAvailable: result.isRouteAvailable && tokens.length > 0 }
    }
    return result
  }

  async recoverDepositAddress(
    quoteResponse: NearQuoteResponse,
  ): ReturnType<NearIntentsBridgeProvider['recoverDepositAddress']> {
    try {
      const { quote, quoteRequest, timestamp } = quoteResponse
      if (!quote?.depositAddress) return null

      // json-stringify-deterministic is byte-identical to the
      // json-stable-stringify the SDK uses (pinned by the golden-hash test).
      const stringifiedQuote = jsonStringify(buildNearQuoteHashInput(quote, quoteRequest, timestamp))

      const quoteHash = utils.sha256(utils.toUtf8Bytes(stringifiedQuote)) as `0x${string}`
      const depositAddress = utils.getAddress(quote.depositAddress) as `0x${string}`

      const { signature } = await this.api.getAttestation({ quoteHash, depositAddress })
      if (!signature || !utils.isHexString(signature)) return null

      const message = utils.hexConcat([ATTESTATION_PREFIX, ATTESTATION_VERSION_BYTE, depositAddress, quoteHash])

      return {
        address: utils.recoverAddress(utils.keccak256(message), signature) as `0x${string}`,
        quoteHash,
        stringifiedQuote,
        // Safe: isHexString guarded above
        attestationSignature: signature as `0x${string}`,
      }
    } catch {
      return null
    }
  }
}
