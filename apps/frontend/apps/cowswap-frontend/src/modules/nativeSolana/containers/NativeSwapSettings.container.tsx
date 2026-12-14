import { useAtom, useAtomValue } from 'jotai'
import type { ReactNode } from 'react'

import { Trans } from '@lingui/react/macro'
import { formatOphisSolanaAmount, JITO_PILOT_TIP } from '@ophis/solana-sdk'

import * as styledEl from '../pure/SwapForm.styled'
import {
  jitoAvailableAtom,
  jitoPreferenceAtom,
  nativeSolanaFormAtom,
  nativeSolanaReviewAtom,
} from '../state/trade.atoms'

export function NativeSwapSettings({ disabled, title }: { disabled: boolean; title: boolean }): ReactNode {
  const [form, setForm] = useAtom(nativeSolanaFormAtom)
  const slippage = (
    <styledEl.Settings>
      <Trans>Slippage limit</Trans>
      <select
        aria-label="Slippage limit"
        disabled={disabled}
        value={form.slippageBps}
        onChange={(event) => setForm({ ...form, slippageBps: Number(event.target.value) })}
      >
        <option value={10}>0.1%</option>
        <option value={50}>0.5%</option>
        <option value={100}>1%</option>
      </select>
    </styledEl.Settings>
  )
  return (
    <>
      {title ? (
        <styledEl.Line>
          <strong className="swap-title">
            <Trans>Swap</Trans>
          </strong>
          {slippage}
        </styledEl.Line>
      ) : (
        slippage
      )}
      <SandwichProtectionSetting disabled={disabled} />
    </>
  )
}

function SandwichProtectionSetting({ disabled }: { disabled: boolean }): ReactNode {
  const [preferred, setPreferred] = useAtom(jitoPreferenceAtom)
  const available = useAtomValue(jitoAvailableAtom)
  const review = useAtomValue(nativeSolanaReviewAtom)
  if (!(available ?? review?.quote.jitoTip)) return null
  const tip = formatOphisSolanaAmount(JITO_PILOT_TIP, 9)
  return (
    <label>
      <input
        type="checkbox"
        checked={preferred !== false}
        disabled={disabled}
        onChange={(event) => setPreferred(event.target.checked)}
      />
      <Trans>Sandwich protection via Jito ({tip} SOL tip)</Trans>
    </label>
  )
}
