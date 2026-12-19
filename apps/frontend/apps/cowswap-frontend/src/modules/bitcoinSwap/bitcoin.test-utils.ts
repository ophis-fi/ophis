import { coins, type BitcoinRoute } from './bitcoinRates.service'

jest.mock('@satora/swap', () => ({
  TOKEN_MESSENGER_V2: '0x9999999999999999999999999999999999999999',
  PERMIT2_ADDRESS: '0x1111111111111111111111111111111111111111',
  Asset: {
    USDC_ARBITRUM: { tokenId: '0x3333333333333333333333333333333333333333' },
    USDT_ARBITRUM: { tokenId: '0x4444444444444444444444444444444444444444' },
    USDC_ETHEREUM: { tokenId: '0x5555555555555555555555555555555555555555' },
    USDT_ETHEREUM: { tokenId: '0x6666666666666666666666666666666666666666' },
    BTC_ONCHAIN: { chain: 'Bitcoin', tokenId: 'btc' },
    BTC_LIGHTNING: { chain: 'Lightning', tokenId: 'btc' },
  },
  getCctpBridgeTokens: () => [
    { chain: '8453', symbol: 'USDC', decimals: 6, token_id: '0x7777777777777777777777777777777777777777' },
  ],
  getUsdt0BridgeTokens: () => [
    { chain: '10', symbol: 'USDT', decimals: 6, token_id: '0x8888888888888888888888888888888888888888' },
  ],
  isBridgedTarget: (chain: string) => chain !== '42161',
  invoiceAmountMsat: () => 100000000n,
  invoicePaymentHash: () => 'mock',
}))

export const [coin] = coins
if (!coin) throw Error('Missing test coin')
export const route: BitcoinRoute = { coin, sellBtc: false, rail: 'Bitcoin' }
export const recipient = '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa'
export const owner = '0x1111111111111111111111111111111111111111'
