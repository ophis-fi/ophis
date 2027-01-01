import { lazy, ReactNode, Suspense } from 'react'

import { isInjectedWidget } from '@cowprotocol/common-utils'

import { Callout } from 'ophis/ds'
import { Link, useLocation } from 'react-router'

import { useToggleWalletModal } from 'legacy/state/application/hooks'

import { Web3Status } from 'modules/wallet'

import { ActionButton } from './Affiliate.styled'

const SolanaWalletPicker = lazy(() =>
  import('modules/nativeSolana').then((module) => ({ default: module.SolanaWalletPicker })),
)

export function AffiliateNetworkPicker({
  solana,
  needsMessageSigning,
}: {
  solana: boolean
  needsMessageSigning: boolean
}): ReactNode {
  const { pathname, search } = useLocation()
  function link(network: string): string {
    const params = new URLSearchParams(search)
    params.set('network', network)
    return pathname + '?' + params
  }
  return (
    <>
      <nav aria-label="Referral wallet network">
        <Link aria-current={!solana ? 'page' : undefined} to={link('evm')}>
          EVM
        </Link>
        {' · '}
        <Link aria-current={solana ? 'page' : undefined} to={link('solana')}>
          Solana
        </Link>
      </nav>
      {needsMessageSigning && (
        <Callout tone="warning" title="Message signing required">
          <p>
            Connect a wallet that supports Solana message signing to activate a referral or access your partner
            dashboard.
          </p>
          <Suspense fallback={null}>
            <SolanaWalletPicker />
          </Suspense>
        </Callout>
      )}
    </>
  )
}

// Only embedded widgets lack the shared header and its wallet dialogs.
export function ConnectWalletCta({
  children = 'Connect Wallet',
  solana = false,
}: {
  children?: ReactNode
  solana?: boolean
}): ReactNode {
  const toggleWalletModal = useToggleWalletModal()

  if (solana)
    return (
      <Suspense fallback={<span>Loading wallets…</span>}>
        <SolanaWalletPicker />
      </Suspense>
    )

  return (
    <>
      <ActionButton type="button" onClick={toggleWalletModal}>
        {children}
      </ActionButton>
      {isInjectedWidget() && <Web3Status hideConnectButton />}
    </>
  )
}
