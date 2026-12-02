import { fireEvent, screen } from '@testing-library/react'
import { OtcEscrowContext, OPHIS_FEE_ESCROW } from 'ophis/otc'

import { OtcPageView } from './Otc.page'
import { emptyState, MAKER, NOW_MS, readyState, renderView } from './Otc.page.test.utils'

describe('OtcPageView guarded write panels', () => {
  it('mounts a write panel only when the guarded controller supplies one', () => {
    renderView(
      <OtcEscrowContext.Provider value={OPHIS_FEE_ESCROW}>
        <OtcPageView
          state={readyState()}
          account={MAKER}
          nowMs={NOW_MS}
          writeEnabled
          createPanel={<button type="button">Guarded local create</button>}
        />
      </OtcEscrowContext.Provider>,
    )
    expect(screen.getByText(/local Ethereum fork/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Create/ }))
    expect(screen.getByRole('button', { name: 'Guarded local create' })).toBeTruthy()
  })

  it('keeps fork create available while list verification is unavailable', () => {
    renderView(
      <OtcEscrowContext.Provider value={OPHIS_FEE_ESCROW}>
        <OtcPageView
          state={emptyState('unavailable')}
          account={MAKER}
          nowMs={NOW_MS}
          writeEnabled
          createPanel={<button type="button">Guarded local create</button>}
        />
      </OtcEscrowContext.Provider>,
    )
    expect(screen.getByText(/could not verify the order book/i)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    expect(screen.getByRole('button', { name: 'Guarded local create' })).toBeTruthy()
  })
})
