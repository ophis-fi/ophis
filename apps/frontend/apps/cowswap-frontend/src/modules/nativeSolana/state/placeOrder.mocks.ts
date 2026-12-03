import { mockWebLocks } from './webLocks.test-utils'

mockWebLocks()

jest.mock(
  '@ophis/solana-sdk',
  () => ({
    OphisSolanaHttpError: class extends Error {},
    solanaAddress: (address: string) => address,
    SOLANA_NATIVE_ASSET: 'native',
    OPHIS_LOCAL_WALLET_RPC: 'http://127.0.0.1:18899',
    TOKEN_PROGRAM_ADDRESS: 'token',
    fetchOphisSolanaMint: async (_api: string, address: string) => ({ address, tokenProgram: 'token', decimals: 6 }),
    prepareOphisWalletAtomicSwap: jest.fn(),
    fetchOphisWalletActionReceipt: jest.fn(),
    fetchOphisSolanaOrder: jest.fn().mockRejectedValue(Error('Order not indexed')),
    fetchOphisSolanaChainContext: jest.fn().mockResolvedValue({
      programAddress: 'program',
      genesisHash: 'genesis',
      lastValidBlockHeight: 135n,
    }),
    verifyOphisMintMetadata: jest.fn(),
    readOphisSellAllowance: jest.fn().mockResolvedValue(null),
    parseOphisSolanaAmount: () => 1000000000n,
    supportsOphisProtectedSwap: () => true,
    isOphisJitoPilotPair: (_sell: string, buy: string) => buy === 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    fetchOphisSolanaQuote: async (_url: string, input: { jitoProtection?: boolean }) => ({
      ...(input.jitoProtection && { jitoTip: { recipient: 'tip', lamports: '10000' } }),
      verified: true,
      quote: {
        nativeProtocolFee: {
          estimatedLamports: '500',
          maxLamports: '3405',
          rateLamports: '10000000',
          rateBuyAtoms: '1000000',
        },
      },
      expiration: new Date(Date.now() + 60_000).toISOString(),
    }),
    checkedQuoteAppData: jest.fn(),
    ophisSolanaWalletSigner: jest.fn(),
    prepareOphisSolanaOrderFromQuote: async () => ({
      uid: '0x' + '12'.repeat(32),
      orderPda: 'pda',
      payer: 'owner',
      intent: { sellTokenAccount: 'sell-account' },
      instructions: [],
    }),
    getOrderIntentEncoder: () => ({ encode: () => new Uint8Array(213).fill(13) }),
    getOrderIntentDecoder: () => ({
      decode: (raw: Uint8Array) => ({
        sellTokenAccount: raw[0] === 42 ? 'other-temporary-source' : 'sell-account',
        validTo: Math.floor(Date.now() / 1000) + 1800,
      }),
    }),
    readOphisOrderAccount: jest.fn().mockResolvedValue({
      account: { cancelled: false, amountWithdrawn: 0n, intent: { sellAmount: 10n } },
      slot: 8n,
    }),
    sendOphisSolanaWalletTransaction: jest.fn(),
  }),
  { virtual: true },
)
jest.mock('entities/solana', () => ({
  OPHIS_SOLANA_CONFIG: { api: 'https://example.org', genesis: 'genesis', program: 'program', chain: 'solana:devnet' },
  solanaConnectionAtom: jest.requireActual<typeof import('jotai')>('jotai').atom(null),
}))
jest.mock('../services/privateSettlement.service', () => ({ privateSettlementEnabled: false }))

afterEach(() => jest.restoreAllMocks())

beforeEach(() => {
  localStorage.clear()
  jest.clearAllMocks()
})
