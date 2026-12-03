import {
  isOphisJitoPilotPair,
  supportsOphisProtectedSwap,
  type OphisSolanaChainContext,
  type OphisSolanaQuoteRequest,
} from '@ophis/solana-sdk'

import type { NativeSolanaForm } from './trade.service'
import type { SolanaConnection } from 'entities/solana'

export function supportsJitoForSwap(
  connection: SolanaConnection,
  form: Pick<NativeSolanaForm, 'sellMint' | 'buyMint'>,
): boolean {
  return (
    typeof navigator.locks?.request === 'function' &&
    isOphisJitoPilotPair(form.sellMint, form.buyMint) &&
    supportsOphisProtectedSwap(connection.wallet, connection.account)
  )
}

export function walletQuoteMode(
  context: OphisSolanaChainContext,
  connection: SolanaConnection,
  form: NativeSolanaForm,
  onProtectionAvailable?: (context: OphisSolanaChainContext) => void,
): Pick<OphisSolanaQuoteRequest, 'executionMode' | 'jitoProtection' | 'slippageBps'> {
  const available = !!context.jitoProtection && supportsJitoForSwap(connection, form)
  if (available && form.jitoProtection === undefined) onProtectionAvailable?.(context)
  if (form.jitoProtection && !available)
    throw Error('Sandwich protection is unavailable for this wallet or network. Review your swap settings.')
  return {
    ...(context.walletAtomic && { executionMode: 'walletAtomic', slippageBps: form.slippageBps }),
    ...(form.jitoProtection !== false && available && { jitoProtection: true }),
  }
}
