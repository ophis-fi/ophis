import { atom, useAtom, useAtomValue, useSetAtom } from 'jotai'
import { type MouseEventHandler, type ReactNode, useState } from 'react'

import { isIframe, isInjectedWidget } from '@cowprotocol/common-utils'

import { Trans } from '@lingui/react/macro'
import { formatOphisSolanaAmount, type MeshChain } from '@ophis/solana-sdk'
import { OPHIS_SOLANA_CONFIG } from 'entities/solana'
import { SOLANA_USDT } from 'entities/tenet'
import { ChevronDown } from 'react-feather'

import { TENET_ENABLED } from 'common/constants/featureFlags'

import { MeshBridge } from './MeshBridge.container'

import * as styledEl from '../pure/SwapForm.styled'
import { privateSettlementEnabled } from '../services/privateSettlement.service'
import { clearNativeSolanaReviewAtom, nativeSolanaBusyAtom, nativeSolanaFormAtom } from '../state/trade.atoms'

const meshTargetAtom = atom<MeshChain | undefined>(undefined)

export function useMeshTarget(
  picker: 'buy' | 'sell' | null,
  close: () => void,
  open: MouseEventHandler<HTMLButtonElement>,
): {
  mesh: ReactNode
  selectBridge?: (chain: MeshChain) => void
  reset(): void
  bridge: ReactNode
} {
  const [form, setForm] = useAtom(nativeSolanaFormAtom)
  const clearQuote = useSetAtom(clearNativeSolanaReviewAtom)
  const [target, setTarget] = useAtom(meshTargetAtom)
  const [received, onReceive] = useState<bigint>()
  const mainnet =
    TENET_ENABLED &&
    !privateSettlementEnabled &&
    OPHIS_SOLANA_CONFIG?.chain === 'solana:mainnet' &&
    !isIframe() &&
    !isInjectedWidget()
  const eligible = mainnet && form.sellMint === SOLANA_USDT
  const mesh = eligible && !form.buyMint ? target : undefined
  const select = (chain: MeshChain): void => {
    clearQuote()
    setForm({ ...form, buyMint: '' })
    setTarget(chain)
    close()
  }
  const route = mesh ? { chain: mesh, fromSolana: true, amount: form.amount, onReceive } : undefined
  const busy = useAtomValue(nativeSolanaBusyAtom)
  const amount = received ? formatOphisSolanaAmount(received, 6) : '—'
  const token = mesh === 1 ? 'USDT · Ethereum' : 'USDT0 · Arbitrum'
  return {
    mesh: mesh && (
      <styledEl.Panel>
        <styledEl.Caption>
          <Trans>You receive</Trans>
        </styledEl.Caption>
        <styledEl.Line>
          <styledEl.AmountText aria-live="polite">{amount}</styledEl.AmountText>
          <styledEl.TokenButton type="button" aria-label={'Buy token: ' + token} onClick={open} disabled={busy}>
            <styledEl.Coin alt="" src="/logos/token-usdt.png" />
            {token}
            <ChevronDown size={16} aria-hidden="true" />
          </styledEl.TokenButton>
        </styledEl.Line>
      </styledEl.Panel>
    ),
    selectBridge: eligible && picker === 'buy' ? select : undefined,
    reset: () => setTarget(undefined),
    bridge: mainnet && !picker && <MeshBridge route={route} />,
  }
}
