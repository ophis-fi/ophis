import { useCallback, useMemo, useState, type ReactNode } from 'react'

import { USDC_MAINNET, WETH_MAINNET } from '@cowprotocol/common-const'
import { useWalletInfo } from '@cowprotocol/wallet'

import { Trans } from '@lingui/react/macro'
import { Badge, Section } from 'ophis/ds'
import { formatOtcAmount, OtcTokenSelect, useOtcEscrow } from 'ophis/otc'

import { OtcActionControl } from './OtcActionControl.container'
import { OtcIssuerNotice } from './OtcIssuerNotice.pure'
import { otcFillAmountAllowed } from './otcOrderTerms'
import { OtcFeeSummary } from './OtcOrderTermsSummary.pure'
import { OtcUsdValue } from './OtcUsdValue.pure'
import * as styledEl from './OtcWrite.styled'
import { OTC_REVIEWED_TOKENS, parseOtcCreateDraft, reviewedOtcToken, type OtcReviewedToken } from './otcWriteForm'
import { OtcWriteNotice } from './OtcWriteNotice.pure'
import { getOtcActionReviewKey } from './otcWriteOrder.utils'
import { useOtcUsdAmount } from './useOtcUsdAmount'

import type { OtcActionDefinition } from './useOtcActionController'
import type { Address } from 'viem'

interface OtcCreateFieldsProps {
  tokenA: OtcReviewedToken
  tokenB: OtcReviewedToken
  amountA: string
  amountB: string
  onTokenA(address: Address): void
  onTokenB(address: Address): void
  onAmountA(value: string): void
  onAmountB(value: string): void
  parsedAmountA: bigint | null
  parsedAmountB: bigint | null
  usdValueA: string | null
  usdValueB: string | null
  usdLoadingA: boolean
  usdLoadingB: boolean
}

function OtcCreateFields(props: OtcCreateFieldsProps): ReactNode {
  const { tokenA, tokenB, amountA, amountB, parsedAmountA, parsedAmountB } = props
  return (
    <styledEl.WriteGrid>
      <styledEl.WriteField>
        <Trans>You escrow</Trans>
        <OtcTokenSelect
          label="Maker escrow token"
          value={tokenA}
          disabledAddress={tokenB.address}
          onSelect={(token) => props.onTokenA(token.address)}
        />
        <input
          aria-label="Maker escrow amount"
          inputMode="decimal"
          autoComplete="off"
          placeholder="0.00"
          value={amountA}
          onChange={(event) => props.onAmountA(event.target.value)}
        />
        <OtcUsdValue amount={parsedAmountA} value={props.usdValueA} isLoading={props.usdLoadingA} />
      </styledEl.WriteField>
      <styledEl.WriteField>
        <Trans>You request</Trans>
        <OtcTokenSelect
          label="Requested token"
          value={tokenB}
          disabledAddress={tokenA.address}
          onSelect={(token) => props.onTokenB(token.address)}
        />
        <input
          aria-label="Requested amount"
          inputMode="decimal"
          autoComplete="off"
          placeholder="0.00"
          value={amountB}
          onChange={(event) => props.onAmountB(event.target.value)}
        />
        <OtcUsdValue amount={parsedAmountB} value={props.usdValueB} isLoading={props.usdLoadingB} />
      </styledEl.WriteField>
    </styledEl.WriteGrid>
  )
}

export function OtcCreatePanel({ onConfirmed }: { onConfirmed?: () => void }): ReactNode {
  const { account } = useWalletInfo()
  const manifest = useOtcEscrow()
  const legacyRecovery = manifest.version === 'swapboard-v1'
  const [tokenAAddress, setTokenAAddress] = useState<Address>(WETH_MAINNET.address)
  const [tokenBAddress, setTokenBAddress] = useState<Address>(USDC_MAINNET.address)
  const [amountA, setAmountA] = useState('')
  const [amountB, setAmountB] = useState('')
  const [reviewedKey, setReviewedKey] = useState<string | null>(null)
  const tokenA = reviewedOtcToken(tokenAAddress) ?? OTC_REVIEWED_TOKENS[0]
  const tokenB = reviewedOtcToken(tokenBAddress) ?? OTC_REVIEWED_TOKENS[1]
  const draft = useMemo(
    () => parseOtcCreateDraft({ tokenA, amountA, tokenB, amountB }),
    [amountA, amountB, tokenA, tokenB],
  )
  const parsedAmountA = draft?.amountA ?? null
  const parsedAmountB = draft?.amountB ?? null
  const usdAmountA = useOtcUsdAmount(tokenA, parsedAmountA)
  const usdAmountB = useOtcUsdAmount(tokenB, parsedAmountB)
  const resetKey = getOtcActionReviewKey(
    account,
    [tokenA.address, draft?.amountA ?? amountA.trim(), tokenB.address, draft?.amountB ?? amountB.trim()],
    manifest,
  )
  const reviewed = reviewedKey === resetKey
  const handleConfirmed = useCallback(() => onConfirmed?.(), [onConfirmed])
  const definition = useMemo<OtcActionDefinition>(
    () => ({
      executeLabel: 'Create escrow order',
      ready: !legacyRecovery && draft !== null && otcFillAmountAllowed(draft.amountB, manifest),
      unavailableLabel: legacyRecovery ? 'No allowance to revoke' : undefined,
      reviewed,
      resetKey,
      executeIntent: !legacyRecovery && account && draft ? { kind: 'create', account, draft } : null,
      approvalIntent: !legacyRecovery && account && draft ? { kind: 'approve-create', account, draft } : null,
      revokeIntent: account
        ? { kind: 'revoke-create', account, draft: { tokenA: tokenA.address, tokenB: tokenB.address } }
        : null,
      allowanceToken: tokenA.address,
      allowanceTokenDecimals: tokenA.decimals,
      allowanceTokenSymbol: tokenA.symbol,
      requiredAllowance: draft?.amountA ?? null,
    }),
    [account, draft, legacyRecovery, manifest, resetKey, reviewed, tokenA, tokenB],
  )

  return (
    <Section id="otc-create" title={legacyRecovery ? 'Manage previous allowances' : 'Create escrow order'}>
      <OtcCreateFields
        tokenA={tokenA}
        tokenB={tokenB}
        amountA={amountA}
        amountB={amountB}
        onTokenA={setTokenAAddress}
        onTokenB={setTokenBAddress}
        onAmountA={setAmountA}
        onAmountB={setAmountB}
        parsedAmountA={parsedAmountA}
        parsedAmountB={parsedAmountB}
        usdValueA={usdAmountA.value}
        usdValueB={usdAmountB.value}
        usdLoadingA={usdAmountA.isLoading}
        usdLoadingB={usdAmountB.isLoading}
      />
      {draft && (
        <styledEl.WriteSummary>
          <Badge tone="audit">Exact approval only</Badge>
          <p>
            Escrow: {formatOtcAmount(draft.amountA, tokenA.decimals)} {tokenA.symbol}
          </p>
          <p>
            <Trans>Requested amount</Trans> {formatOtcAmount(draft.amountB, tokenB.decimals)} {tokenB.symbol}
          </p>
          <OtcFeeSummary price={draft.amountB} token={tokenB} manifest={manifest} />
          <OtcIssuerNotice escrowToken={tokenA} paymentToken={tokenB} />
        </styledEl.WriteSummary>
      )}
      <OtcWriteNotice />
      <styledEl.ReviewLabel>
        <input
          type="checkbox"
          disabled={!draft}
          checked={reviewed}
          onChange={(event) => setReviewedKey(event.target.checked ? resetKey : null)}
        />
        I reviewed both exact token amounts, the escrow risks, and the absence of automatic expiry.
      </styledEl.ReviewLabel>
      <OtcActionControl definition={definition} onConfirmed={handleConfirmed} />
    </Section>
  )
}
