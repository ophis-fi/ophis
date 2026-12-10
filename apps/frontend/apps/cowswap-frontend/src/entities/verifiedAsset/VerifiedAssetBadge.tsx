import { ReactNode } from 'react'

import { AssetBadgeTooltip } from '@cowprotocol/ui'

import { t } from '@lingui/core/macro'

import { STOCK_LABELS, isStockIssuer, type Verification } from './verifiedAsset'

export function VerifiedAssetBadge({ verified }: { verified: Verification | 'Sunrise' | undefined }): ReactNode {
  if (!verified || verified === 'circleSymbol' || verified === 'mismatch') return null
  if (verified === 'Sunrise' || isStockIssuer(verified)) {
    return (
      <AssetBadgeTooltip
        showLabel
        label={verified === 'Sunrise' ? verified : STOCK_LABELS[verified]}
        description={t`This token address matches the stock listing on this network.`}
      />
    )
  }
  const native = verified === 'native'
  return (
    <AssetBadgeTooltip
      label={native ? t`Native currency` : t`Issued by ${verified}`}
      description={
        native
          ? t`This currency is used to pay network fees.`
          : t`The token address matches the issuer’s published address on this network.`
      }
    />
  )
}
