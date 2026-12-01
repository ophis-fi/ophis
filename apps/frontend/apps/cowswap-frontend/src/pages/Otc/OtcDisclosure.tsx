import type { ReactNode } from 'react'

import { Trans } from '@lingui/react/macro'
import { Accordion, Callout } from 'ophis/ds'
import { Lock } from 'react-feather'

export function OtcDisclosure(): ReactNode {
  return (
    <Callout
      tone="planned"
      title={
        <>
          <Lock size={15} aria-hidden="true" /> <Trans>Escrow terms</Trans>
        </>
      }
    >
      <p>
        <Trans>
          Anyone can fill the whole order at your price until you cancel. Ophis cannot pause escrow or recover deposits.
        </Trans>
      </p>
      <Accordion summary={<Trans>How escrow works</Trans>}>
        <ul>
          <li>
            <Trans>
              Assets in these orders are deposited into an external immutable escrow contract that Ophis does not
              operate and cannot pause.
            </Trans>
          </li>
          <li>
            <Trans>Creating and cancelling orders costs Ethereum gas; nothing on this surface is gas-free.</Trans>
          </li>
          <li>
            <Trans>
              Orders do not expire on-chain. An order stays open until it is filled or the maker cancels it.
            </Trans>
          </li>
          <li>
            <Trans>Fills are all-or-nothing. Partial fills are not supported.</Trans>
          </li>
          <li>
            <Trans>Public transactions may be raced by other participants.</Trans>
          </li>
          <li>
            <Trans>
              Only Ophis-reviewed assets are supported in this interface. Unreviewed tokens are shown read-only.
            </Trans>
          </li>
        </ul>
      </Accordion>
    </Callout>
  )
}
