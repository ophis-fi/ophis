import { HYPEREVM_CHAIN_ID, HYPEREVM_FLOW } from '@cowprotocol/common-const'
import { QuoteAndPost, SigningScheme } from '@cowprotocol/cow-sdk'
import { QuoteBridgeRequest } from '@cowprotocol/sdk-bridging'

import { bridgingSdk } from 'tradingSdk/bridgingSdk'

import { assertHyperEvmWallet } from 'common/services/assertHyperEvmReady'

import { getSwapQuote } from './getSwapQuote'

jest.mock('tradingSdk/bridgingSdk', () => ({ bridgingSdk: { getQuote: jest.fn() } }))
jest.mock('@cowprotocol/common-const', () => ({
  ...jest.requireActual('@cowprotocol/common-const'),
  HYPEREVM_TRADING: true,
}))

const account = '0x0000000000000000000000000000000000000001'
const server = 1_900_000_000
const send = jest.fn()
const signer = { _isSigner: true, provider: { send }, getAddress: async () => account }
const adapter = { _signer: signer, getAddress: signer.getAddress }
const params = { sellTokenChainId: HYPEREVM_CHAIN_ID, account, signer, amount: 20n } as unknown as QuoteBridgeRequest
const tx = { to: HYPEREVM_FLOW, chainId: 999, value: '0x14', gasLimit: '0x10000', data: '0x' }
const post = jest.fn()

beforeEach(() => {
  jest.useFakeTimers()
  jest.spyOn(global, 'fetch').mockResolvedValue(new Response(null, { status: 204 }))
  post.mockReset()
  send.mockReset().mockImplementation(async (m: string) => (m === 'eth_chainId' ? '0x3e7' : [account]))
})
afterEach(() => {
  jest.useRealTimers()
  jest.restoreAllMocks()
})

async function request(skew = 0, delay = 0, validTo = server + 300): ReturnType<typeof getSwapQuote> {
  const local = (server + skew) * 1000
  jest.setSystemTime(local)
  jest.mocked(bridgingSdk.getQuote).mockImplementationOnce(async () => {
    jest.setSystemTime(local + delay)
    return {
      quoteResults: {
        tradeParameters: { validFor: 300 },
        quoteResponse: { quote: { validTo }, verified: true, expiration: new Date((server + 30) * 1000).toISOString() },
      },
      postSwapOrderFromQuote: post,
    } as unknown as QuoteAndPost
  })
  return getSwapQuote(params, {})
}

it.each([-120, 120])('counts quote and metadata delays with a %i second clock offset', async (skew) => {
  const quote = await request(skew, 8000)
  const deadline = (server + skew + 30) * 1000
  await quote.postSwapOrderFromQuote({ additionalParams: { signingScheme: SigningScheme.EIP712 } })
  const { signingScheme, expectedChainId, beforeWalletRequest } = post.mock.calls[0][0].additionalParams
  expect(expectedChainId).toBe(999)
  expect(signingScheme).toBe(SigningScheme.EIP712)
  jest.setSystemTime(deadline - 1)
  await beforeWalletRequest(adapter)
  jest.setSystemTime(deadline)
  await expect(beforeWalletRequest(adapter)).rejects.toThrow('Quote expired')
})

it.each([
  [31_000, server + 300],
  [0, NaN],
])('rejects late or invalid quotes before posting', async (delay, validTo) => {
  const quote = await request(0, delay, validTo)
  await expect(quote.postSwapOrderFromQuote({})).rejects.toThrow('Quote expired')
  expect(post).not.toHaveBeenCalled()
})

it('checks the live account, network and native deposit after upload', async () => {
  const quote = await request()
  await quote.postSwapOrderFromQuote({})
  const guard = post.mock.calls[0][0].additionalParams.beforeWalletRequest
  await guard(adapter, tx)
  const switched = { ...adapter, _signer: { ...signer, provider: { send: jest.fn().mockResolvedValue('0x1') } } }
  await expect(guard(switched, tx)).rejects.toThrow()
  await expect(guard(switched)).rejects.toThrow()
  await expect(guard({ getAddress: signer.getAddress })).rejects.toThrow()
  for (const change of [{ to: account }, { chainId: 1 }, { value: '0x15' }]) {
    await expect(guard(adapter, { ...tx, ...change })).rejects.toThrow()
  }
  await expect(guard({ ...adapter, getAddress: async () => HYPEREVM_FLOW }, tx)).rejects.toThrow()
  send.mockResolvedValueOnce('0x1')
  await expect(guard(adapter, tx)).rejects.toThrow()
  send.mockResolvedValueOnce('0x3e7').mockResolvedValueOnce([])
  await expect(guard(adapter, tx)).rejects.toThrow()
})

it('finishes an admitted presign without a new proof but refuses a new order', async () => {
  const quote = await request()
  const check = (): Promise<void> => assertHyperEvmWallet(999, signer, account, quote.reviewDeadline)
  jest.mocked(global.fetch).mockResolvedValue(new Response(null, { status: 503 }))
  await check()
  await expect(quote.postSwapOrderFromQuote({})).rejects.toThrow('temporarily unavailable')
  jest.setSystemTime((server + 31) * 1000)
  await expect(check()).rejects.toThrow('Quote expired')
  await assertHyperEvmWallet(1, undefined, account, undefined)
})
