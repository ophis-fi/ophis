import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { ReactNode, useEffect, useRef, useState } from 'react'

import { useMediaQuery } from '@cowprotocol/common-hooks'

import { Trans } from '@lingui/react/macro'
import { OPHIS_SOLANA_CONFIG, solanaConnectionAtom } from 'entities/solana'
import { useAssetVerificationResolver } from 'entities/verifiedAsset'
import { AssetSwapFieldsLayout } from 'ophis/components/AssetSwap/AssetSwapFields'

import { NetworkSelector } from 'modules/networkSelector'

import { NativeSwapSettings } from './NativeSwapSettings.container'
import { BuyPanel, LocalTestFunds, SellPanel } from './SolanaTradePanels.container'
import { SolanaWalletAction } from './SolanaWalletAction.container'
import { StockLayout, type StockLayoutMode } from './StockLayout.container'
import { SunrisePriceAction } from './SunriseStocks.container'
import { useMeshTarget } from './useMeshTarget'

import { useAutomaticSolanaQuote } from '../hooks/useAutomaticSolanaQuote'
import { useSunrisePreview } from '../hooks/useSunrisePreview'
import { AssetPicker } from '../pure/AssetPicker.pure'
import * as styledEl from '../pure/SwapForm.styled'
import { mainnetUsdc, solanaAssetIdentity } from '../services/assets.service'
import { privateSettlementEnabled } from '../services/privateSettlement.service'
import {
  cachedSunriseMarketsAtom,
  sellAmountStateAtom,
  sunriseMarketsAtom,
  solanaCachedCatalogAtom,
  solanaMainnetCatalogAtom,
  walletAssetListAtom,
  walletHoldingsMapAtom,
} from '../state/assets.atoms'
import {
  clearNativeSolanaReviewAtom,
  nativeSolanaBusyAtom,
  nativeSolanaFormAtom,
  nativeSolanaQuoteErrorAtom,
  nativeSolanaReviewAtom,
} from '../state/trade.atoms'

import type { SunriseMarket } from '../services/sunrise.service'
import type { NativeSolanaReview } from '../services/trade.service'

interface FormProps {
  onReview(review: NativeSolanaReview): void
}

export function NativeSolanaForm({ onReview, allowStocks }: FormProps & { allowStocks?: boolean }): ReactNode {
  const wallet = useAtomValue(solanaConnectionAtom)
  return <NativeSolanaTokenForm key={wallet?.account.address} allowStocks={allowStocks} onReview={onReview} />
}

function NativeSolanaTokenForm({ onReview, allowStocks }: FormProps & { allowStocks?: boolean }): ReactNode {
  const [form, setForm] = useAtom(nativeSolanaFormAtom)
  const busy = useAtomValue(nativeSolanaBusyAtom)
  const desktop = useMediaQuery('(min-width: 1100px)')
  const clearQuote = useSetAtom(clearNativeSolanaReviewAtom)
  const review = useAtomValue(nativeSolanaReviewAtom)
  const [picker, setPicker] = useState<'sell' | 'buy' | null>(null)
  const pickerTrigger = useRef<HTMLButtonElement | null>(null)
  useEffect(() => {
    if (!picker && pickerTrigger.current) {
      pickerTrigger.current.focus()
      pickerTrigger.current = null
    }
  }, [picker])
  const openPicker = (side: 'sell' | 'buy', trigger: HTMLButtonElement): void => {
    pickerTrigger.current = trigger
    setPicker(side)
  }
  useEffect(() => {
    const url = new URL(window.location.href)
    if (!privateSettlementEnabled || url.searchParams.get('pick') !== 'sell') return
    setPicker('sell')
    url.searchParams.delete('pick')
    window.history.replaceState(window.history.state, '', url)
  }, [])
  const { mesh, selectBridge, reset, bridge } = useMeshTarget(picker, setPicker, pickerTrigger)
  const verifyAsset = useAssetVerificationResolver(!!picker && OPHIS_SOLANA_CONFIG?.chain === 'solana:mainnet')
  const catalog = useAtomValue(picker ? solanaMainnetCatalogAtom : solanaCachedCatalogAtom)
  const assets = useAtomValue(walletAssetListAtom)
  const holdings = useAtomValue(walletHoldingsMapAtom)
  const markets = useAtomValue(allowStocks && picker ? sunriseMarketsAtom : cachedSunriseMarketsAtom)
  const listings = allowStocks ? markets.data : undefined
  const sellStock = listings?.find((market) => market.mint === form.sellMint)
  const buyStock = listings?.find((market) => market.mint === form.buyMint)
  const layout: StockLayoutMode = sellStock || buyStock ? (desktop ? 'wide' : 'tabs') : undefined
  const fields = { layout, mesh, openPicker, canQuote: useAutomaticSolanaQuote(), sellStock, buyStock }
  return (
    <StockLayout layout={layout} sell={sellStock} buy={buyStock} assets={assets} picking={!!picker}>
      <SolanaNetworkHeader busy={busy} />
      <styledEl.Fields
        as="form"
        aria-label="Solana swap"
        onSubmit={(event) => {
          event.preventDefault()
          if (picker || mesh || !fields.canQuote) return
          if (review && Date.parse(review.quote.expiration) > Date.now()) onReview(review)
          else clearQuote()
        }}
      >
        <styledEl.Fields hidden={!!picker}>
          <SolanaSwapFields {...fields} />
        </styledEl.Fields>
        {picker && (
          <>
            <AssetPicker
              side={picker}
              selectBridge={selectBridge}
              verifyAsset={(asset) => verifyAsset(solanaAssetIdentity(asset))}
              catalogLoading={catalog.isFetching || (!!allowStocks && markets.isFetching)}
              catalogUnavailable={catalog.isError && !catalog.data}
              assets={assets}
              holdings={holdings}
              other={picker === 'sell' ? form.buyMint : form.sellMint}
              close={() => setPicker(null)}
              select={(asset) => {
                reset()
                setForm(
                  picker === 'sell' ? { ...form, sellMint: asset.mint, amount: '' } : { ...form, buyMint: asset.mint },
                )
                setPicker(null)
              }}
            />
            {allowStocks && markets.isError && (
              <styledEl.Helper role="status">
                <Trans>Sunrise stocks could not be loaded.</Trans>
                <styledEl.SmallButton type="button" onClick={() => void markets.refetch()}>
                  <Trans>Try again</Trans>
                </styledEl.SmallButton>
              </styledEl.Helper>
            )}
          </>
        )}
      </styledEl.Fields>
      {bridge}
    </StockLayout>
  )
}

function SolanaSwapFields({
  layout,
  mesh,
  openPicker,
  canQuote,
  sellStock,
  buyStock,
}: {
  layout: StockLayoutMode
  mesh: ReactNode
  openPicker(side: 'sell' | 'buy', trigger: HTMLButtonElement): void
  canQuote: boolean
  sellStock?: SunriseMarket
  buyStock?: SunriseMarket
}): ReactNode {
  const [form, setForm] = useAtom(nativeSolanaFormAtom)
  const busy = useAtomValue(nativeSolanaBusyAtom)
  const review = useAtomValue(nativeSolanaReviewAtom)
  const quoteError = useAtomValue(nativeSolanaQuoteErrorAtom)
  const { solShortfall } = useAtomValue(sellAmountStateAtom)
  const clearQuote = useSetAtom(clearNativeSolanaReviewAtom)
  const paired =
    form.sellMint === mainnetUsdc.mint ? buyStock : form.buyMint === mainnetUsdc.mint ? sellStock : undefined
  const sunrise = !review && (!canQuote || quoteError) ? paired : undefined
  const price = useSunrisePreview(sunrise, !!buyStock, form.amount)
  const inline = layout === 'tabs'
  const settings = !(mesh || sunrise) && <NativeSwapSettings disabled={busy} title={layout === 'wide'} />
  return (
    <>
      {!inline && settings}
      <AssetSwapFieldsLayout
        input={<SellPanel settings={inline && settings} open={(event) => openPicker('sell', event.currentTarget)} />}
        output={
          mesh ?? <BuyPanel estimated={price.estimated} open={(event) => openPicker('buy', event.currentTarget)} />
        }
        reverse={{
          loading: false,
          disabled: !form.buyMint || busy,
          onClick: () => setForm({ ...form, sellMint: form.buyMint, buyMint: form.sellMint, amount: '' }),
        }}
      />
      {!paired && Boolean(buyStock) !== Boolean(sellStock) && (
        <styledEl.Helper>
          <Trans>Sunrise quotes this stock in USDC.</Trans>
          <styledEl.SmallButton
            type="button"
            disabled={busy}
            onClick={() =>
              setForm(
                buyStock ? { ...form, sellMint: mainnetUsdc.mint, amount: '' } : { ...form, buyMint: mainnetUsdc.mint },
              )
            }
          >
            <Trans>Use USDC</Trans>
          </styledEl.SmallButton>
        </styledEl.Helper>
      )}
      <LocalTestFunds />
      {!solShortfall && quoteError && (
        <styledEl.Helper role="alert">
          {quoteError}
          {sunrise && (
            <styledEl.SmallButton type="button" disabled={busy} onClick={() => clearQuote()}>
              <Trans>Refresh quote</Trans>
            </styledEl.SmallButton>
          )}
        </styledEl.Helper>
      )}
      <SolanaWalletAction
        stock={!!layout}
        canQuote={canQuote}
        busy={busy}
        reviewReady={!!review}
        quoteFailed={!!quoteError}
      >
        {mesh ? (
          false
        ) : sunrise ? (
          <SunrisePriceAction price={price} symbol={sunrise.symbol} invalid={!!form.amount && !price.atoms} />
        ) : undefined}
      </SolanaWalletAction>
    </>
  )
}

function SolanaNetworkHeader({ busy }: { busy: boolean }): ReactNode {
  return (
    <styledEl.Line>
      <NetworkSelector inSwapHeader nativeSolanaSelected disabled={busy} />
      {OPHIS_SOLANA_CONFIG?.chain === 'solana:localnet' && (
        <span>
          <Trans>Local test network</Trans>
        </span>
      )}
      {OPHIS_SOLANA_CONFIG?.chain === 'solana:devnet' && (
        <span>
          <Trans>Solana devnet · Test tokens</Trans>
        </span>
      )}
      {privateSettlementEnabled && (
        <span>
          <Trans>Private mainnet test · Real funds</Trans>
        </span>
      )}
    </styledEl.Line>
  )
}
