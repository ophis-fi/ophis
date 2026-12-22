import { atom, useAtom, useAtomValue, useSetAtom } from 'jotai'
import { type MouseEventHandler, type ReactNode, type RefObject, useMemo, useState } from 'react'

import { USDT0_LOGO_URL } from '@cowprotocol/common-const'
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
  setPicker: (next: 'buy' | null) => void,
  triggerRef: RefObject<HTMLButtonElement | null>,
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
  const busy = useAtomValue(nativeSolanaBusyAtom)
  return useMemo(() => {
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
      setPicker(null)
    }
    const open: MouseEventHandler<HTMLButtonElement> = (event) => {
      triggerRef.current = event.currentTarget
      setPicker('buy')
    }
    const route = mesh ? { chain: mesh, fromSolana: true, amount: form.amount, onReceive } : undefined
    const amount = received ? formatOphisSolanaAmount(received, 6) : '—'
    const token = mesh === 1 ? 'USDT · Ethereum' : 'USDT0 · Arbitrum'
    return {
      mesh: mesh ? (
        <styledEl.Panel>
          <styledEl.Caption>
            <Trans>You receive</Trans>
          </styledEl.Caption>
          <styledEl.Line>
            <styledEl.AmountText aria-live="polite">{amount}</styledEl.AmountText>
            <styledEl.TokenButton type="button" aria-label={'Buy token: ' + token} onClick={open} disabled={busy}>
              <styledEl.Coin alt="" src={mesh === 1 ? '/logos/token-usdt.png' : USDT0_LOGO_URL} />
              {token}
              <ChevronDown size={16} aria-hidden="true" />
            </styledEl.TokenButton>
          </styledEl.Line>
        </styledEl.Panel>
      ) : null,
      selectBridge: eligible && picker === 'buy' ? select : undefined,
      reset: () => setTarget(undefined),
      bridge: mainnet && !picker ? <MeshBridge route={route} /> : null,
    }
  }, [form, busy, received, target, clearQuote, picker, setPicker, setForm, setTarget, triggerRef])
}
