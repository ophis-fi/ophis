import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'

import { setupI18n } from '@lingui/core'
import { I18nProvider } from '@lingui/react'
import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { queryClientAtom } from 'jotai-tanstack-query'

import { NativeSolanaForm } from './NativeSolanaForm.container'

import { mainnetUsdc } from '../services/assets.service'

export {
  fetchOphisOrderSolReserve,
  fetchOphisWalletHoldings,
  solanaAddress,
  supportsOphisProtectedSwap,
} from '@ophis/solana-sdk'
export { solanaConnectionAtom } from 'entities/solana'

jest.mock(
  '@ophis/solana-sdk',
  () => ({
    SOLANA_NATIVE_ASSET: '11111111111111111111111111111111',
    OPHIS_MAINNET_PROGRAM: 'program',
    JITO_PILOT_TIP: 10_000n,
    isOphisJitoPilotPair: (sell: string, buy: string) =>
      sell === 'SOL' && buy === 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    supportsOphisProtectedSwap: jest.fn().mockReturnValue(false),
    fetchOphisMarketSellMints: jest.fn().mockResolvedValue([]),
    fetchOphisWalletSwapCosts: jest
      .fn()
      .mockResolvedValue({ reserve: 2_646_600n, nativeWrapRent: 0n, solverInputRent: 0n }),
    getOphisNativeSellFeeCap: jest.fn((size: bigint) => (size * 1_039_505n) / 100_000_000n),
    WRAPPED_SOL_MINT: 'So11111111111111111111111111111111111111112',
    solanaAddress: (value: string) => {
      if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value)) throw Error('Invalid address')
      return value
    },
    fetchOphisSolanaChainContext: async () => ({ programAddress: 'program', genesisHash: 'mainnet' }),
    fetchOphisOrderSolReserve: jest.fn().mockResolvedValue(2646600n),
    fetchOphisWalletHoldings: jest.fn().mockResolvedValue([
      { mint: '11111111111111111111111111111111', atoms: 2822552n, decimals: 9 },
      { mint: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R', atoms: 123n, decimals: 2 },
    ]),
    parseOphisSolanaAmount: (value: string, decimals: number) => BigInt(Math.round(Number(value) * 10 ** decimals)),
    OphisSolanaHttpError: class extends Error {},
    formatOphisSolanaAmount: (atoms: bigint, decimals: number) => String(Number(atoms) / 10 ** decimals),
  }),
  { virtual: true },
)
jest.mock('entities/solana', () => ({
  OPHIS_SOLANA_CONFIG: { api: 'https://example.test', program: 'program', chain: 'solana:mainnet', genesis: 'mainnet' },
  solanaConnectionAtom: jest
    .requireActual('jotai')
    .atom({ wallet: { name: 'Test wallet' }, account: { address: '11111111111111111111111111111111', features: [] } }),
  solanaWalletsAtom: jest.requireActual('jotai').atom([]),
  solanaWalletBusyAtom: jest.requireActual('jotai').atom(false),
  solanaWalletErrorAtom: jest.requireActual('jotai').atom(null),
}))
jest.mock('./MeshBridge.container', () => ({
  MeshBridge: ({ route }: { route?: { chain: number } }) =>
    route ? <button>Review route {route.chain}</button> : null,
}))
jest.mock('common/constants/featureFlags', () => ({
  ...jest.requireActual('common/constants/featureFlags'),
  TENET_ENABLED: true,
}))
jest.mock('modules/networkSelector', () => ({ NetworkSelector: () => null }))
jest.mock('./SolanaWalletConnect.container', () => ({ SolanaWalletConnect: () => null }))
jest.mock('ophis/components/AssetSwap/AssetSwapFields', () => ({
  AssetSwapFieldsLayout: ({
    input,
    output,
    reverse,
  }: {
    input: ReactNode
    output: ReactNode
    reverse: { onClick(): void; disabled: boolean }
  }) => (
    <>
      {input}
      <button type="button" onClick={reverse.onClick} disabled={reverse.disabled}>
        Reverse tokens
      </button>
      {output}
    </>
  ),
}))

jest.mock('ophis/components/PriceChart', () => ({
  MarketChart: ({ tokenAddress, quoteAddress }: { tokenAddress: string; quoteAddress: string }) => (
    <aside aria-label="Price chart">
      {tokenAddress} / {quoteAddress}
    </aside>
  ),
}))

const originalFetch = global.fetch
afterEach(() => {
  global.fetch = originalFetch
  jest.restoreAllMocks()
})

export function renderForm(onReview = jest.fn(), allowStocks = false): ReturnType<typeof createStore> {
  const store = createStore()
  store.get(queryClientAtom).clear()
  render(
    <Provider store={store}>
      <I18nProvider i18n={setupI18n({ locale: 'en', messages: { en: {} } })}>
        <QueryClientProvider client={store.get(queryClientAtom)}>
          <NativeSolanaForm onReview={onReview} allowStocks={allowStocks} />
        </QueryClientProvider>
      </I18nProvider>
    </Provider>,
  )
  return store
}

export async function selectUsdcToReceive(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: 'Buy token: Select token' }))
  const picker = within(screen.getByRole('region', { name: 'You buy' }))
  fireEvent.click(await picker.findByTitle(mainnetUsdc.mint))
}
