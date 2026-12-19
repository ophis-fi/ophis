import { atom, useAtom, useAtomValue, useSetAtom } from 'jotai'
import { useEffect, useMemo } from 'react'

import { getCurrencyAddress } from '@cowprotocol/common-utils'
import { SupportedChainId } from '@cowprotocol/cow-sdk'
import { useIsSafeWallet, useWalletDetails, useWalletInfo } from '@cowprotocol/wallet'

import { orderBookApi, solverRegistryEnvironment } from 'cowSdk'
import { atomWithQuery } from 'jotai-tanstack-query'
import { isVolumeOnlyChain } from 'ophis/partnerFeeDefault'

import { TradeType, useDerivedTradeState, useIsHooksTradeType, useIsWrapOrUnwrap } from 'modules/trade'
import { hostFeeKindAtom, useVolumeFee } from 'modules/volumeFee'

import { useIsProviderNetworkDeprecated } from 'common/hooks/useIsProviderNetworkDeprecated'
import { useIsProviderNetworkUnsupported } from 'common/hooks/useIsProviderNetworkUnsupported'
import { isOphisBaseFee, WaitMode } from 'common/utils/isWaitAndSave'

import { BatchSchedule, fetchSchedule, isOphisOrderbook } from './schedule.service'

const selectionAtom = atom<string | null>(null)

export function useWaitSelected(): boolean {
  return !!useAtomValue(selectionAtom)
}

export function useWaitAndSaveUpdater(): WaitMode | undefined {
  const { enabled, mode } = useWaitAndSave()
  const reset = useSetAtom(selectionAtom)
  useEffect(() => {
    if (!enabled) reset(null)
  }, [enabled, reset])
  useEffect(() => () => reset(null), [reset])
  return enabled ? mode : undefined
}

interface WaitAndSave {
  mode: WaitMode
  enabled: boolean
  schedule: BatchSchedule | null
  canSelect: boolean
  setEnabled(enabled: boolean): void
}

function useEligibleBase(): string | undefined {
  const { chainId, account } = useWalletInfo()
  const { allowsOffchainSigning, isSmartContractWallet } = useWalletDetails()
  const { inputCurrency, outputCurrency, tradeType } = useDerivedTradeState() || {}
  const excluded = [
    useIsSafeWallet(),
    useIsWrapOrUnwrap(),
    useIsHooksTradeType(),
    useIsProviderNetworkDeprecated(),
    useIsProviderNetworkUnsupported(),
    useAtomValue(hostFeeKindAtom),
    !account,
    !allowsOffchainSigning,
    isSmartContractWallet !== false,
    inputCurrency?.isNative,
    tradeType !== TradeType.SWAP,
    inputCurrency?.chainId !== chainId,
    outputCurrency?.chainId !== chainId,
  ]
  const fee = useVolumeFee()
  return excluded.some(Boolean) ? undefined : eligibleBase(chainId, fee)
}

function eligibleBase(chainId: SupportedChainId, fee: ReturnType<typeof useVolumeFee>): string | undefined {
  const base = orderBookApi.context.baseUrls?.[chainId]
  if (!base) return undefined
  if (isVolumeOnlyChain(chainId)) {
    return isOphisOrderbook(base, chainId) && isOphisBaseFee(fee) ? base : undefined
  }
  if (chainId === SupportedChainId.SEPOLIA || !base.startsWith('https://api.cow.fi/')) return undefined
  return solverRegistryEnvironment(chainId) === 'prod' ? base : undefined
}

function useSchedule(base: string | undefined, chainId: number): BatchSchedule | null {
  const query = useMemo(
    () =>
      atomWithQuery(() => ({
        queryKey: ['ophis-wait-and-save', chainId, base],
        enabled: !!base,
        queryFn: ({ signal }) => (base ? fetchSchedule(base, chainId, signal) : null),
        staleTime: 60000,
        refetchInterval: 30000,
        retry: false,
      })),
    [base, chainId],
  )
  const { data = null, isError, isStale } = useAtomValue(query)
  return isError || isStale ? null : data
}

export function useWaitAndSave(): WaitAndSave {
  const { account, chainId } = useWalletInfo()
  const { inputCurrency, outputCurrency, orderKind } = useDerivedTradeState() || {}
  const base = useEligibleBase()
  const schedule = useSchedule(base, chainId)
  const [selected, setSelected] = useAtom(selectionAtom)
  const key =
    base && account && inputCurrency && outputCurrency
      ? [base, chainId, account, getCurrencyAddress(inputCurrency), getCurrencyAddress(outputCurrency), orderKind].join(
          '/',
        )
      : null

  return {
    mode: isVolumeOnlyChain(chainId) ? 'ophis' : 'cow',
    enabled: key !== null && key === selected,
    schedule,
    canSelect: !!key && !!schedule,
    setEnabled: (enabled) => setSelected(enabled && schedule ? key : null),
  }
}
