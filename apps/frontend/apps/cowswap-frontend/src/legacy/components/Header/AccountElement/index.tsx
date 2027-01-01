import { useAtomValue } from 'jotai'
import { ReactNode, useCallback, useRef, useState } from 'react'

import { useFeatureFlags } from '@cowprotocol/common-hooks'
import { ButtonSecondary } from '@cowprotocol/ui'
import { useWalletInfo } from '@cowprotocol/wallet'

import { Trans } from '@lingui/react/macro'
import { solanaConnectionAtom } from 'entities/solana'
import ReactDOM from 'react-dom'

import { useToggleAccountModal } from 'modules/account'
import {
  NotificationBell,
  NotificationSidebar,
  useHasNotificationSubscription,
  useNotificationAlertDismissal,
  useUnreadSidebarNotificationsCount,
} from 'modules/notifications'
import { Web3Status } from 'modules/wallet'

import { CowSwapAnalyticsCategory, toCowSwapGtmEvent } from 'common/analytics/types'

import { NotificationAlertPopover } from './NotificationAlertPopover'
import { Wrapper } from './styled'

interface AccountElementProps {
  className?: string
  showConnect?: boolean
}

interface NotificationSidebarPortalProps {
  portalTarget: HTMLElement | null
  isSidebarOpen: boolean
  onClose: () => void
  initialSettingsOpen: boolean
}

export function AccountElement({ className, showConnect = false }: AccountElementProps): ReactNode {
  const { active, account } = useWalletInfo()
  const evmConnected = !!(active && account)
  const solana = useAtomValue(solanaConnectionAtom)
  const toggleAccountModal = useToggleAccountModal()
  const unreadNotificationsCount = useUnreadSidebarNotificationsCount()
  const { isDismissed, dismiss } = useNotificationAlertDismissal()
  const { areTelegramNotificationsEnabled } = useFeatureFlags()
  const { hasSubscription, isLoading } = useHasNotificationSubscription()

  const [isSidebarOpen, setSidebarOpen] = useState(false)
  const [shouldOpenSettings, setShouldOpenSettings] = useState(false)
  const wrapperRef = useRef<HTMLDivElement>(null)

  const shouldShowPopover =
    areTelegramNotificationsEnabled && !!account && !isDismissed && !hasSubscription && !isLoading

  const handleEnableAlerts = (): void => {
    setShouldOpenSettings(areTelegramNotificationsEnabled)
    setSidebarOpen(true)
    dismiss()
  }

  const handleBellClick = useCallback(() => {
    if (shouldShowPopover) {
      dismiss()
    }
    setSidebarOpen(true)
  }, [shouldShowPopover, dismiss])

  const portalTarget = typeof document !== 'undefined' ? document.body : null

  // Web3Status also hosts the wallet dialogs opened by the ticket.
  return (
    <>
      <Wrapper className={className} $standalone={showConnect} active={evmConnected || !!solana} ref={wrapperRef}>
        <Web3Status
          compact={showConnect}
          onClick={evmConnected ? toggleAccountModal : undefined}
          hideConnectButton={!account && (!showConnect || !!solana)}
        />
        {!evmConnected && solana && (
          <ButtonSecondary type="button" title={solana.account.address} onClick={toggleAccountModal}>
            <Trans>Account</Trans>
          </ButtonSecondary>
        )}
        {account && (
          <NotificationAlertPopover
            show={shouldShowPopover}
            onEnableAlerts={handleEnableAlerts}
            onDismiss={dismiss}
            containerRef={wrapperRef}
          >
            <NotificationBell
              unreadCount={unreadNotificationsCount}
              data-click-event={createNotificationClickEventData(
                unreadNotificationsCount === 0 ? 'click-bell' : 'click-bell-with-pending-notifications',
              )}
              onClick={handleBellClick}
            />
          </NotificationAlertPopover>
        )}
      </Wrapper>

      <NotificationSidebarPortal
        portalTarget={portalTarget}
        isSidebarOpen={isSidebarOpen}
        onClose={() => {
          setSidebarOpen(false)
          setShouldOpenSettings(false)
        }}
        initialSettingsOpen={shouldOpenSettings}
      />
    </>
  )
}

function createNotificationClickEventData(event: string): string {
  return toCowSwapGtmEvent({
    category: CowSwapAnalyticsCategory.NOTIFICATIONS,
    action: event,
  })
}

function NotificationSidebarPortal({
  portalTarget,
  isSidebarOpen,
  onClose,
  initialSettingsOpen,
}: NotificationSidebarPortalProps): ReactNode {
  if (!portalTarget) return null

  return ReactDOM.createPortal(
    <NotificationSidebar isOpen={isSidebarOpen} onClose={onClose} initialSettingsOpen={initialSettingsOpen} />,
    portalTarget,
  )
}
