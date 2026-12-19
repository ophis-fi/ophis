import { useMemo } from 'react'

import { useIsEoaEthFlow, useIsWrapOrUnwrap } from 'modules/trade'

import { useWaitSelected } from 'common/hooks/useWaitSelected'
import useNativeCurrency from 'lib/hooks/useNativeCurrency'

import { RowDeadlineContent } from '../../pure/Row/RowDeadline'

// TODO: Add proper return type annotation
// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export function RowDeadline({ deadline }: { deadline: number }) {
  const isEoaEthFlow = useIsEoaEthFlow()
  const nativeCurrency = useNativeCurrency()
  const isWrapOrUnwrap = useIsWrapOrUnwrap()
  const wait = useWaitSelected()

  const props = useMemo(() => {
    const displayDeadline = Math.floor(deadline / 60) + ' minutes'
    return {
      userDeadline: deadline,
      symbols: [nativeCurrency?.symbol ?? 'ETH'],
      displayDeadline,
      isEoaEthFlow,
      isWrapOrUnwrap,
    }
  }, [isEoaEthFlow, isWrapOrUnwrap, nativeCurrency?.symbol, deadline])

  if (wait || !isEoaEthFlow || isWrapOrUnwrap) {
    return null
  }

  return <RowDeadlineContent {...props} />
}
