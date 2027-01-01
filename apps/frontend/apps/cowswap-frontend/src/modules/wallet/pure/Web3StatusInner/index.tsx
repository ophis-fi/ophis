import { ReactNode, useMemo } from 'react'

import { LAUNCH_DARKLY_VIEM_MIGRATION } from '@cowprotocol/common-const'
import { useMediaQuery } from '@cowprotocol/common-hooks'
import { shortenAddress } from '@cowprotocol/common-utils'
import { Command } from '@cowprotocol/types'
import { Loader, RowBetween, Media } from '@cowprotocol/ui'
import { ConnectionType, ConnectorType } from '@cowprotocol/wallet'

import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import ICON_WALLET from 'assets/icon/wallet.svg'
import { AlertTriangle } from 'react-feather'
import SVG from 'react-inlinesvg'
import { useTheme } from 'styled-components/macro'
import { useConnection } from 'wagmi'

import { CowSwapAnalyticsCategory, CowSwapGtmEvent, toCowSwapGtmEvent } from 'common/analytics/types'

import { Text, UnfillableWarning, Web3StatusConnect, Web3StatusConnected } from './styled'

import { StatusIcon } from '../StatusIcon'

export interface Web3StatusInnerProps {
  account?: string
  pendingCount: number
  connectWallet: Command
  connectionType: ConnectionType
  ensName?: string | null
  showUnfillableOrdersAlert?: boolean
  /**
   * When true, the pre-connection "Connect wallet" pill is not rendered.
   * Used by hosts (e.g. the Ophis header) that already surface a contextual
   * Connect CTA elsewhere and just want this slot to mount the WalletModal.
   */
  hideConnectButton?: boolean
  compact?: boolean
}

export function Web3StatusInner(props: Web3StatusInnerProps): ReactNode {
  const {
    account,
    pendingCount,
    ensName,
    connectionType,
    connectWallet,
    showUnfillableOrdersAlert,
    hideConnectButton,
  } = props

  const { isOphisMobileSwap } = useTheme()
  const { connector } = useConnection()
  const hasPendingTransactions = !!pendingCount
  const isUpToExtraSmall = useMediaQuery(Media.upToExtraSmall(false))
  const isUpToTiny = useMediaQuery(Media.upToTiny(false))

  const connectWalletEvent = useMemo(
    (): CowSwapGtmEvent => ({
      category: CowSwapAnalyticsCategory.WALLET,
      action: 'Connect wallet button click',
      label: `${connectionType}${ensName ? ' (ENS)' : ''}`,
      value: pendingCount,
    }),
    [connectionType, ensName, pendingCount],
  )

  if (account) {
    return (
      <Web3StatusConnected id="web3-status-connected" pending={hasPendingTransactions}>
        {hasPendingTransactions ? (
          <RowBetween gap="6px">
            <Text>
              <Trans>{pendingCount} Pending</Trans>
            </Text>{' '}
            {showUnfillableOrdersAlert ? (
              <UnfillableWarning>
                <AlertTriangle size={18} />
              </UnfillableWarning>
            ) : (
              <Loader stroke="currentColor" />
            )}
          </RowBetween>
        ) : (
          <Text>{ensName || shortenAddress(account, isUpToTiny ? 4 : isUpToExtraSmall ? 3 : 4)}</Text>
        )}
        {!hasPendingTransactions && (
          <StatusIcon
            connectionType={LAUNCH_DARKLY_VIEM_MIGRATION ? (connector?.type as ConnectorType) : connectionType}
          />
        )}
      </Web3StatusConnected>
    )
  }

  // Ophis: callers can opt out of the visible pre-connection pill (e.g. the
  // header already shows a contextual Connect CTA in the swap form). We still
  // need <Web3Status /> to mount so the WalletModal portal renders.
  if (hideConnectButton) {
    return null
  }

  return (
    <Web3StatusConnect
      id="connect-wallet"
      onClick={connectWallet}
      data-click-event={toCowSwapGtmEvent(connectWalletEvent)}
      faded={!account}
    >
      <Text>{props.compact || isOphisMobileSwap ? <Trans>Connect</Trans> : <Trans>Connect wallet</Trans>}</Text>
      <SVG src={ICON_WALLET} title={t`Wallet`} />
    </Web3StatusConnect>
  )
}
