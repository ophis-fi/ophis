import { ReactNode, useMemo } from 'react'

import {
  BalancesAndAllowancesUpdater,
  isBffSupportedNetwork,
  PriorityTokensUpdater,
  useIsBffFailed,
} from '@cowprotocol/balances-and-allowances'
import { useFeatureFlags } from '@cowprotocol/common-hooks'
import { useWalletInfo } from '@cowprotocol/wallet'

import { useBalancesContext } from 'entities/balancesContext/useBalancesContext'

import { useSourceChainId } from 'modules/tokensList'
import { usePriorityTokenAddresses } from 'modules/trade'

import { useOrdersFilledEventsTrigger } from '../hooks/useOrdersFilledEventsTrigger'

function shouldApplyBffBalances(account: string | undefined, percentage: number | boolean | undefined): boolean {
  // Early exit for 100%, meaning should be enabled for everyone
  if (percentage === 100) {
    return true
  }

  // Falsy conditions
  if (typeof percentage !== 'number' || !account || percentage < 0 || percentage > 100) {
    return false
  }

  return BigInt(account) % 100n < percentage
}

export function CommonPriorityBalancesAndAllowancesUpdater(): ReactNode {
  const sourceChainId = useSourceChainId().chainId
  const { account } = useWalletInfo()
  const balancesContext = useBalancesContext()
  const balancesAccount = balancesContext.account || account

  const priorityTokenAddresses = usePriorityTokenAddresses()
  const priorityTokenAddressesAsArray = useMemo(() => {
    return Array.from(priorityTokenAddresses.values())
  }, [priorityTokenAddresses])

  const { bffBalanceEnabledPercentage } = useFeatureFlags()
  const isBffFailed = useIsBffFailed()
  const isBffSupportNetwork = isBffSupportedNetwork(sourceChainId)
  const isBffEnabled = shouldApplyBffBalances(account, bffBalanceEnabledPercentage)
  const isBffSwitchedOn = isBffEnabled && !isBffFailed && isBffSupportNetwork
  const invalidateCacheTrigger = useOrdersFilledEventsTrigger()

  return (
    <>
      {!isBffSwitchedOn ? (
        <PriorityTokensUpdater
          chainId={sourceChainId}
          account={balancesAccount}
          tokenAddresses={priorityTokenAddressesAsArray}
        />
      ) : null}
      <BalancesAndAllowancesUpdater
        account={balancesAccount}
        chainId={sourceChainId}
        isBffSwitchedOn={isBffSwitchedOn}
        isBffEnabled={isBffEnabled}
        excludedTokens={priorityTokenAddresses}
        invalidateCacheTrigger={invalidateCacheTrigger}
      />
    </>
  )
}
