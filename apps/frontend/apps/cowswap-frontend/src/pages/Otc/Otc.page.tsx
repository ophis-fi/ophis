/**
 * OtcPage — Ethereum OTC surface with separately gated wallet actions.
 *
 * Browse and inspect fixed-price escrow orders on the external immutable
 * Swapboard contract. Production defaults to read-only. Wallet actions mount
 * only when an explicitly configured write mode passes its gates; signing stays isolated in ophis/otcWrite.
 *
 * Data flow: on-chain snapshot (settlement authority, fail-closed) +
 * subgraph enrichment (ages/history, optional). Rows are labeled
 * "Verified on-chain" only after direct reconciliation.
 *
 * AGENTS.md compliance: named exports, page logic in *.page.tsx with a pure
 * view (OtcPageView) testable without hooks.
 */
import { useCallback, useState, type ReactNode } from 'react'

import { useWalletInfo } from '@cowprotocol/wallet'

import { Trans, useLingui } from '@lingui/react/macro'
import { Callout, PageShell } from 'ophis/ds'
import { OPHIS_ETHEREUM_OTC_MANIFEST, OPHIS_FEE_ESCROW, OtcEscrowContext, useOtcEscrow, useOtcData } from 'ophis/otc'
import { OtcCreatePanel } from 'ophis/otcWrite'
import { CheckCircle, Grid, Layers, Plus, RefreshCw } from 'react-feather'
import { Link, Navigate, useSearchParams } from 'react-router'

import { Routes as RoutesEnum } from 'common/constants/routes'

import { BadgeRow, OtcStack, Toolbar, RetryButton, TabBar, TabButton } from './Otc.styled'
import { OtcDisclosure } from './OtcDisclosure'
import { buildOtcDisplayRows, filterBrowseRows } from './otcDisplay'
import { BrowsePanel, MyOrdersPanel, OtcStateNotices, ReadOnlyCreatePanel } from './OtcPagePanels'
import { useOtcNow } from './useOtcNow'
import { useOtcPageEnabled, useOtcWriteEnabled } from './useOtcPageEnabled'

import type { OtcDataState } from 'ophis/otc'

type OtcTab = 'browse' | 'mine' | 'create'

const TAB_ICONS = { browse: Grid, mine: Layers, create: Plus }
const TABS: readonly OtcTab[] = ['browse', 'mine', 'create']

function OtcTabLabel({ tab, recoveryOnly }: { tab: OtcTab; recoveryOnly: boolean }): ReactNode {
  if (tab === 'browse') return <Trans>Browse</Trans>
  if (tab === 'mine') return <Trans>My orders</Trans>
  return recoveryOnly ? <Trans>Manage allowances</Trans> : <Trans>Create</Trans>
}

export interface OtcPageViewProps {
  state: OtcDataState
  account: string | undefined
  nowMs: number
  createPanel?: ReactNode
  writeEnabled?: boolean
  onRetry?(): void
  canary?: boolean
}

function OtcLede({ writeEnabled, canary }: { writeEnabled: boolean; canary: boolean }): ReactNode {
  const manifest = useOtcEscrow()
  if (manifest.version === 'swapboard-v1' && process.env.REACT_APP_OTC_WRITE_MODE === 'public') {
    return <Trans>Manage existing Swapboard orders and token allowances.</Trans>
  }
  if (!writeEnabled) return <Trans>Browse fixed-price Ethereum orders in read-only mode.</Trans>
  if (canary) return <Trans>Restricted Ethereum canary. Trades use real assets.</Trans>
  if (process.env.REACT_APP_OTC_WRITE_MODE !== 'public') return <Trans>Trading on a local Ethereum fork.</Trans>
  return <Trans>Set a price, escrow your tokens, or fill an open order on Ethereum.</Trans>
}

export function OtcPageView({
  state,
  account,
  nowMs,
  createPanel,
  writeEnabled = false,
  canary = false,
  onRetry,
}: OtcPageViewProps): ReactNode {
  const { t } = useLingui()
  const manifest = useOtcEscrow()
  const [tab, setTab] = useState<OtcTab>('browse')
  const rows = buildOtcDisplayRows(state)
  const dataReady = state.status === 'ready' || state.status === 'degraded'
  const verifiedBlock = state.snapshot?.blockNumber.toString() ?? null

  return (
    <PageShell
      width="wide"
      title={<Trans>OTC desk</Trans>}
      lede={<OtcLede writeEnabled={writeEnabled} canary={canary} />}
    >
      <OtcStack>
        <Toolbar>
          <TabBar role="group" aria-label={t`OTC views`}>
            {TABS.map((item) => {
              const Icon = TAB_ICONS[item]
              return (
                <TabButton
                  key={item}
                  type="button"
                  $active={tab === item}
                  aria-pressed={tab === item}
                  onClick={() => setTab(item)}
                >
                  <Icon size={16} aria-hidden="true" />
                  <OtcTabLabel tab={item} recoveryOnly={writeEnabled && manifest.version === 'swapboard-v1'} />
                </TabButton>
              )
            })}
          </TabBar>
          {verifiedBlock && (
            <BadgeRow>
              <CheckCircle size={15} aria-hidden="true" />
              <Trans>Verified at block {verifiedBlock}</Trans>
            </BadgeRow>
          )}
        </Toolbar>
        {state.status === 'loading' && (
          <p role="status">
            <Trans>Loading OTC orders from Ethereum...</Trans>
          </p>
        )}

        {state.status === 'unavailable' && (
          <Callout tone="warning" title={<Trans>OTC data unavailable</Trans>}>
            <p>
              {state.rateLimited ? (
                <Trans>The Ethereum provider is rate-limiting requests. Try again shortly.</Trans>
              ) : (
                <Trans>Ethereum could not verify the order book.</Trans>
              )}
            </p>
            {onRetry && (
              <RetryButton type="button" onClick={onRetry}>
                <RefreshCw size={14} aria-hidden="true" />
                <Trans>Retry</Trans>
              </RetryButton>
            )}
          </Callout>
        )}

        {dataReady && <OtcStateNotices state={state} />}
        {dataReady && tab === 'browse' && <BrowsePanel rows={filterBrowseRows(rows)} nowMs={nowMs} />}
        {dataReady && tab === 'mine' && <MyOrdersPanel rows={rows} account={account} nowMs={nowMs} />}
        {tab === 'create' && (createPanel ?? <ReadOnlyCreatePanel />)}
        <Link to={manifest.version === 'swapboard-v1' ? '/otc' : '/otc?escrow=swapboard'}>
          {manifest.version === 'swapboard-v1' ? (
            <Trans>Ophis fee escrow</Trans>
          ) : (
            <Trans>View previous Swapboard orders and allowances</Trans>
          )}
        </Link>
        <OtcDisclosure />
      </OtcStack>
    </PageShell>
  )
}

export function OtcPage(): ReactNode {
  const [params] = useSearchParams()
  const legacy = params.get('escrow') === 'swapboard'
  const manifest = legacy ? OPHIS_ETHEREUM_OTC_MANIFEST : OPHIS_FEE_ESCROW
  return (
    <OtcEscrowContext.Provider key={manifest.version} value={manifest}>
      <OtcDesk />
    </OtcEscrowContext.Provider>
  )
}

function OtcDesk(): ReactNode {
  const enabled = useOtcPageEnabled()
  const writeEnabled = useOtcWriteEnabled()
  const { account } = useWalletInfo()
  const [refreshSignal, setRefreshSignal] = useState(0)
  const nowMs = useOtcNow()
  const state = useOtcData(enabled, refreshSignal)
  const refresh = useCallback(() => setRefreshSignal((current) => current + 1), [])

  if (!enabled) return <Navigate to={RoutesEnum.HOME} replace />

  return (
    <OtcPageView
      state={state}
      account={account}
      nowMs={nowMs}
      onRetry={refresh}
      writeEnabled={writeEnabled}
      canary={process.env.REACT_APP_OTC_WRITE_MODE === 'canary'}
      createPanel={writeEnabled ? <OtcCreatePanel onConfirmed={refresh} /> : undefined}
    />
  )
}
