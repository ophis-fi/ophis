import { ReactNode } from 'react'

import { Trans } from '@lingui/react/macro'
import styled from 'styled-components/macro'

const Heading = styled.h1`
  margin: 16px 0;
  font: 550 26px/1.15 var(--ophis-font-body);
  letter-spacing: -0.035em;
  color: ${({ theme }) => theme.text};
`

export function MobileSwapHeading({ review = false }: { review?: boolean }): ReactNode {
  return <Heading>{review ? <Trans>Review your swap</Trans> : <Trans>Swap</Trans>}</Heading>
}
