jest.mock(
  '@ophis/solana-sdk',
  () => ({
    OphisSolanaHttpError: class extends Error {},
    solanaAddress: (value: string) => value,
    OPHIS_LOCAL_WALLET_RPC: 'http://127.0.0.1:18899',
    SOLANA_NATIVE_ASSET: 'native',
    TOKEN_PROGRAM_ADDRESS: 'token',
    fetchOphisSolanaChainContext: jest
      .fn()
      .mockResolvedValue({ programAddress: 'own-program', genesisHash: 'own-genesis' }),
    fetchOphisWalletActionReceipt: jest.fn().mockResolvedValue({ status: 'pending' }),
    fetchOphisWalletActionContext: jest.fn().mockResolvedValue({ lastValidBlockHeight: 10n }),
    sendOphisSolanaWalletTransaction: jest.fn().mockResolvedValue('1'.repeat(64)),
    getOrderIntentDecoder: () => ({ decode: () => ({ owner: 'owner' }) }),
    prepareOphisSolanaCancellation: jest.fn(),
    prepareOphisSolanaReclaim: jest.fn(),
    fetchOphisSolanaMint: async (_api: string, address: string) => ({
      address,
      tokenProgram: 'token',
      decimals: 6,
      extensions: [],
    }),
    parseOphisSolanaAmount: () => 1000000n,
    fetchOphisSolanaQuote: jest.fn(),
    ophisSolanaWalletSigner: jest.fn(),
    checkedQuoteAppData: jest.fn(),
    readOphisSellAllowance: async () => null,
    verifyOphisMintMetadata: async () => undefined,
    identifyOphisSolanaOrder: async () => ({ uid: '0x' + '12'.repeat(32), orderPda: 'pda' }),
    readOphisOrderAccount: jest.fn().mockResolvedValue({ account: { createdBy: 'owner' }, slot: 93n }),
    prepareOphisSolanaOrderFromQuote: async () => ({ instructions: [], payer: 'owner' }),
    previewOphisLocalOrder: async () => 1n,
  }),
  { virtual: true },
)
jest.mock('../services/privateSettlement.service', () => ({ privateWalletRpc: 'http://localhost/private/wallet-rpc' }))

jest.mock('entities/solana', () => ({
  OPHIS_SOLANA_MAINNET_API: 'https://solana-mainnet.ophis.fi/solana-api',
  OPHIS_SOLANA_CONFIG: {
    api: 'https://native.ophis.example',
    program: 'own-program',
    genesis: 'own-genesis',
    chain: 'solana:localnet',
  },
  solanaConnectionAtom: jest.requireActual<typeof import('jotai')>('jotai').atom(null),
}))
