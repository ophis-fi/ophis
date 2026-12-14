import { atom } from 'jotai'

import { areAddressesEqual } from '@cowprotocol/cow-sdk'

import {
  type OphisWalletHolding,
  fetchOphisWalletHoldings,
  fetchOphisOrderSolReserve,
  fetchOphisWalletSwapCosts,
  JITO_PILOT_TIP,
  OPHIS_LOCAL_WALLET_RPC,
  OPHIS_MAINNET_PROGRAM,
  SOLANA_NATIVE_ASSET,
  WRAPPED_SOL_MINT,
  parseOphisSolanaAmount,
  solanaAddress,
} from '@ophis/solana-sdk'
import { OPHIS_SOLANA_CONFIG, solanaConnectionAtom } from 'entities/solana'
import { atomWithQuery, queryClientAtom } from 'jotai-tanstack-query'

import { nativeSolanaContextQuery, nativeSolanaFormAtom, nativeSolanaReviewAtom, quoteFormAtom } from './trade.atoms'

import {
  balanceEndpoint,
  fetchMainnetCatalog,
  mainnetUsdc,
  mergeSolanaCatalog,
  nativeAsset,
  networkAssets,
  unknownAsset,
  type SolanaAsset,
  walletAssets,
  walletHoldingsKey,
  walletMint,
} from '../services/assets.service'
import { privateAction, privateSettlementEnabled } from '../services/privateSettlement.service'
import { holdingBalance, quotedNativeFees, nativeSellBudget, tokenSellBudget } from '../services/sellBudget.service'
import { fetchSunriseMarkets, sunriseAvailable } from '../services/sunrise.service'

export const solanaNetworkAssetsAtom = atomWithQuery(() => ({
  queryKey: ['solana-market-tokens', OPHIS_SOLANA_CONFIG?.genesis],
  queryFn: () => networkAssets(OPHIS_SOLANA_CONFIG),
  staleTime: 60_000,
  refetchOnWindowFocus: false,
  retry: false,
}))

const catalogQuery = {
  queryKey: ['solana-mainnet-coingecko-tokens'],
  queryFn: fetchMainnetCatalog,
  staleTime: 30 * 60_000,
  retry: false,
  refetchOnWindowFocus: false,
}
// Both observers share the same cache. The form can read cached metadata without starting a request.
export const solanaMainnetCatalogAtom = atomWithQuery(() => ({
  ...catalogQuery,
  enabled: OPHIS_SOLANA_CONFIG?.chain === 'solana:mainnet',
}))
export const solanaCachedCatalogAtom = atomWithQuery(() => ({ ...catalogQuery, enabled: false }))

const sunriseQuery = {
  queryKey: ['sunrise-stock-markets'],
  queryFn: async ({ signal }: { signal: AbortSignal }) =>
    (await sunriseAvailable(signal)) ? (await fetchSunriseMarkets(signal)).markets : [],
  staleTime: 60_000,
  refetchOnWindowFocus: false,
  retry: false,
}
export const sunriseMarketsAtom = atomWithQuery(() => ({
  ...sunriseQuery,
  enabled: OPHIS_SOLANA_CONFIG?.chain === 'solana:mainnet' && !privateSettlementEnabled,
}))
export const cachedSunriseMarketsAtom = atomWithQuery(() => ({ ...sunriseQuery, enabled: false }))

export const solanaHoldingsAtom = atomWithQuery<OphisWalletHolding[]>((get) => {
  const owner = get(solanaConnectionAtom)?.account.address
  const config = OPHIS_SOLANA_CONFIG
  const rpc = balanceEndpoint(config)
  return {
    queryKey: walletHoldingsKey(config?.genesis, owner),
    enabled: !!owner && !!config && !!rpc,
    queryFn: () => {
      if (!config || !rpc || !owner) throw Error('Wallet balance service unavailable.')
      if (privateSettlementEnabled) {
        return privateAction<(Omit<OphisWalletHolding, 'atoms'> & { atoms: string })[]>('holdings', { owner }).then(
          (rows) => rows.map((row) => ({ ...row, atoms: BigInt(row.atoms) })),
        )
      }
      return fetchOphisWalletHoldings(rpc, config.genesis, solanaAddress(owner))
    },
    staleTime: 30_000,
    refetchOnWindowFocus: rpc === OPHIS_LOCAL_WALLET_RPC,
    refetchInterval: (query) =>
      rpc === OPHIS_LOCAL_WALLET_RPC &&
      query.state.status === 'success' &&
      query.state.data?.some((holding) => holding.mint === SOLANA_NATIVE_ASSET && holding.atoms === 0n)
        ? 5_000
        : false,
    refetchOnReconnect: false,
    retry: false,
  }
})

export const walletAssetListAtom = atom((get) =>
  walletAssets(
    get(solanaNetworkAssetsAtom).data ?? [nativeAsset],
    get(solanaHoldingsAtom).data ?? [],
    mergeSolanaCatalog(
      get(solanaCachedCatalogAtom).data,
      OPHIS_SOLANA_CONFIG?.chain === 'solana:mainnet' && !privateSettlementEnabled
        ? get(cachedSunriseMarketsAtom).data
        : undefined,
    ),
  ),
)

export const selectedSolanaAssetsAtom = atom((get) => {
  const { sellMint, buyMint } = get(nativeSolanaFormAtom)
  const assets = get(walletAssetListAtom)
  const resolve = (mint: string): SolanaAsset =>
    assets.find((asset) => areAddressesEqual(asset.mint, mint)) ?? unknownAsset(mint)
  return { sell: resolve(sellMint), buy: buyMint ? resolve(buyMint) : null }
})

export const walletHoldingsMapAtom = atom(
  (get) => new Map(get(solanaHoldingsAtom).data?.map((row) => [walletMint(row.mint), row])),
)

function atomicReserve(costs: Awaited<ReturnType<typeof fetchOphisWalletSwapCosts>>): {
  fixed: bigint
  returnedBeforeFee: bigint
  walletAtomic: boolean
} {
  return { fixed: costs.reserve, returnedBeforeFee: costs.nativeWrapRent + costs.solverInputRent, walletAtomic: true }
}

export const orderSolReserveAtom = atomWithQuery((get) => {
  const config = OPHIS_SOLANA_CONFIG
  const rpc = balanceEndpoint(config)
  const owner = get(solanaConnectionAtom)?.account.address
  const { sellMint, buyMint } = get(nativeSolanaFormAtom)
  const client = get(queryClientAtom)
  const solver =
    config?.chain === 'solana:mainnet' && config.program === OPHIS_MAINNET_PROGRAM
      ? process.env.REACT_APP_OPHIS_SOLANA_MARKET_SOLVER
      : undefined
  return {
    queryKey: ['solana-order-reserve', config?.genesis, owner, sellMint, buyMint, solver],
    enabled: !!(config && rpc && owner && buyMint && buyMint !== sellMint),
    queryFn: async () => {
      if (!config || !rpc || !owner) throw Error('Wallet balance service unavailable.')
      const context = await client.fetchQuery(nativeSolanaContextQuery)
      const args = [
        rpc,
        config.genesis,
        solanaAddress(owner),
        buyMint === 'SOL' ? SOLANA_NATIVE_ASSET : solanaAddress(buyMint),
        sellMint === 'SOL',
      ] as const
      if (!context.walletAtomic)
        return {
          fixed: await fetchOphisOrderSolReserve(...args),
          returnedBeforeFee: 0n,
          walletAtomic: false,
        }
      const solverInput =
        solver && sellMint
          ? { solver: solanaAddress(solver), sellMint: sellMint === 'SOL' ? WRAPPED_SOL_MINT : solanaAddress(sellMint) }
          : undefined
      return atomicReserve(await fetchOphisWalletSwapCosts(...args, 2, solverInput))
    },
    staleTime: 30_000,
    retry: false,
  }
})

// Sunrise quotes share quantities. The ordinary settlement contract takes raw token units.
function stockDisplayHolding(holding: OphisWalletHolding | undefined): OphisWalletHolding | undefined {
  if (!holding?.uiAmountString || holding.decimals !== 6) return undefined
  try {
    const atoms = parseOphisSolanaAmount(holding.uiAmountString, holding.decimals)
    return atoms > holding.atoms && atoms <= 2n * holding.atoms ? { ...holding, atoms } : undefined
  } catch {
    return undefined
  }
}

const inputBalancesAtom = atom((get) => {
  const { sellMint, buyMint } = get(nativeSolanaFormAtom)
  const balances = get(solanaHoldingsAtom)
  const holdings = get(walletHoldingsMapAtom)
  const balanceKnown = !!balances.data && !balances.isError
  const raw = holdings.get(sellMint)
  const scaled =
    areAddressesEqual(buyMint, mainnetUsdc.mint) && get(selectedSolanaAssetsAtom).sell.listedOn === 'Sunrise'
      ? stockDisplayHolding(raw)
      : undefined
  return {
    scaledStock: !!scaled,
    sale: holdingBalance(scaled ?? raw, balanceKnown, sellMint === 'SOL'),
    nativeBalance: holdingBalance(holdings.get('SOL'), balanceKnown, true).atoms,
    balanceKnown,
  }
})

const currentReserveAtom = atom((get) => {
  const prepared = get(nativeSolanaReviewAtom)?.atomic
  if (prepared) return atomicReserve(prepared.costs)
  const estimate = get(orderSolReserveAtom)
  if (estimate.isError || !estimate.data) return undefined
  return get(quoteFormAtom).jitoProtection
    ? { ...estimate.data, fixed: estimate.data.fixed + JITO_PILOT_TIP }
    : estimate.data
})

export const sellAmountStateAtom = atom((get) => {
  const form = get(nativeSolanaFormAtom)
  const { sale, nativeBalance, balanceKnown, scaledStock } = get(inputBalancesAtom)
  const native = form.sellMint === 'SOL'
  const estimate = get(orderSolReserveAtom)
  const review = get(nativeSolanaReviewAtom)
  const estimated = get(currentReserveAtom)
  const fixed = estimated?.fixed
  const returnedBeforeFee = estimated?.returnedBeforeFee ?? 0n
  const fee = quotedNativeFees(review, returnedBeforeFee)
  const buyWithNativeFee = estimated?.walletAtomic ? form.buyMint : undefined
  const budget = native
    ? nativeSellBudget(sale.atoms, fixed, buyWithNativeFee, fee.cap, returnedBeforeFee)
    : tokenSellBudget(sale.atoms, nativeBalance, fixed, fee.upfront)
  return {
    ...amountAvailability(form.amount, sale.precision, sale.atoms, budget.maximumForEnteredAmount),
    ...budget,
    scaledStock,
    balance: sale.balance,
    precision: sale.precision,
    balanceKnown,
    estimatingTokenOrder: !native && estimate.isLoading,
  }
})

function amountAvailability(
  text: string,
  decimals: number | undefined,
  balance: bigint | undefined,
  spendable: bigint | undefined,
): { valid: boolean; exceeds: boolean; needsSolForFees?: boolean } {
  if (decimals === undefined) {
    // A mint entered manually gets its actual precision when the quote is requested.
    const valid = positiveDecimal(text)
    return { valid, exceeds: valid && balance !== undefined }
  }
  try {
    const amount = parseOphisSolanaAmount(text, decimals)
    const exceeds = balance !== undefined && amount > balance
    const needsSolForFees = !exceeds && spendable !== undefined && amount > spendable
    return {
      valid: amount > 0n && !needsSolForFees,
      exceeds,
      needsSolForFees,
    }
  } catch {
    return { valid: false, exceeds: false }
  }
}

function positiveDecimal(text: string): boolean {
  return text.length <= 300 && /^\d+(?:\.\d*)?$/.test(text) && /[1-9]/.test(text)
}
