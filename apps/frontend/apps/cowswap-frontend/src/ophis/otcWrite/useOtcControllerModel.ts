import { SupportedChainId } from '@cowprotocol/cow-sdk'
import { AccountType } from '@cowprotocol/types'
import { useWalletDetails } from '@cowprotocol/wallet'

import { useOtcEscrow, type OtcManifest } from 'ophis/otc'

import { getOtcCanaryRestriction, isOtcCanaryAccount } from './otcCanaryPolicy'
import { isOtcMainnetMode } from './otcWriteMode.utils'
import { useOtcAccountType } from './useOtcAccountType'
import { useOtcActionModel } from './useOtcActionModel'

import type { OtcActionModel } from './otcActionModel'
import type { OtcNetworkId } from './otcWrite.types'
import type { OtcActionDefinition } from './useOtcActionController'
import type { OtcNetworkReads } from './useOtcNetworkReads'
import type { OtcSubmissionState } from './useOtcSubmission'
import type { Address } from 'viem'

function networkStatus(
  account: Address | undefined,
  chainId: number,
  data: OtcNetworkId | null | undefined,
  error: unknown,
): boolean | null {
  if (!account || chainId !== SupportedChainId.MAINNET) return null
  if (error) return false
  return data === undefined ? null : data !== null
}

interface ControllerModelOptions {
  definition: OtcActionDefinition
  network: OtcNetworkReads
  submission: OtcSubmissionState
  enabled: boolean
  account: Address | undefined
  chainId: number
  writeMode: string | undefined
  switching: boolean
}

export function useOtcControllerModel(options: ControllerModelOptions): OtcActionModel {
  const { definition, network, submission, enabled, account, chainId, writeMode, switching } = options
  const walletRestriction = useWalletRestriction(options)
  const allowance = network.allowanceResponse.data?.allowance ?? null
  const manifest = useOtcEscrow()
  const restriction = canaryRestriction(writeMode === 'canary', definition, manifest)
  const networkVerified = networkStatus(account, chainId, network.networkResponse.data, network.networkResponse.error)
  return useOtcActionModel({
    enabled,
    mainnet: isOtcMainnetMode(writeMode),
    walletRestriction,
    connected: !!account,
    correctChain: chainId === SupportedChainId.MAINNET,
    networkVerified,
    ready: definition.ready && !restriction,
    reviewed: definition.reviewed,
    allowance,
    allowanceFailed: !!network.allowanceResponse.error,
    requiredAllowance: definition.requiredAllowance ?? null,
    recoveryRequired: submission.recoveryRequired,
    allowanceCooldown: submission.allowanceCooldown,
    receiptConfirmed: submission.terminalConfirmed,
    receiptUncertain: submission.uncertainHash !== null || submission.signatureUncertain,
    pendingIntent: switching ? 'switch' : submission.pendingIntent,
    executeLabel: definition.executeLabel,
    unavailableLabel: restriction ?? definition.unavailableLabel ?? 'Complete the order terms',
  })
}

function canaryRestriction(mainnet: boolean, definition: OtcActionDefinition, manifest: OtcManifest): string | null {
  return mainnet && definition.executeIntent
    ? getOtcCanaryRestriction(definition.executeIntent, BigInt(Math.floor(Date.now() / 1_000)), undefined, manifest)
    : null
}

function useWalletRestriction({ writeMode, chainId, enabled, account }: ControllerModelOptions): string | null {
  const mainnet = isOtcMainnetMode(writeMode)
  const type = useOtcAccountType(enabled && mainnet && chainId === SupportedChainId.MAINNET ? account : undefined)
  const wallet = useWalletDetails()
  if (!mainnet) return null
  if (writeMode === 'canary' && !isOtcCanaryAccount(account)) return 'This wallet is not in the OTC canary.'
  return accountRestriction(type, wallet)
}

function accountRestriction(
  type: ReturnType<typeof useOtcAccountType>,
  wallet: ReturnType<typeof useWalletDetails>,
): string | null {
  if (wallet.isSafeApp || wallet.isSmartContractWallet || type === AccountType.SMART_CONTRACT)
    return 'Use a standard Ethereum account. Contract wallets cannot trade here.'
  if (type === AccountType.EIP7702EOA)
    return 'Delegated accounts cannot trade here. Connect a standard Ethereum account.'
  if (type === undefined) return 'Checking Ethereum account…'
  if (type !== AccountType.EOA || wallet.isSmartContractWallet !== false) return 'Wallet type unverified. Retrying…'
  return null
}
