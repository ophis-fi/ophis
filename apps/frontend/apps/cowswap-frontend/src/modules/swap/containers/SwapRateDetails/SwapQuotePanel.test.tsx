import { i18n } from '@lingui/core'
import { I18nProvider } from '@lingui/react'
import { render, screen, within } from '@testing-library/react'
import { SwapQuotePanelContext } from 'ophis/mobile/swapQuotePanel.context'
import { ThemeProvider } from 'styled-components/macro'
import { getCowswapTheme } from 'theme'

import { SwapQuotePanel } from './SwapQuotePanel'

jest.mock('@cowprotocol/tokens', () => ({ TokenLogo: () => null }))
jest.mock('common/hooks/useSolversInfo', () => ({ useSolversInfo: () => ({}) }))

it('moves the quote into the desktop panel and returns it to the ticket when the panel closes', () => {
  const panel = document.createElement('div')
  const ticket = (target: HTMLDivElement | null) => (
    <I18nProvider i18n={i18n}>
      <ThemeProvider theme={getCowswapTheme(false)}>
        <SwapQuotePanelContext.Provider value={target}>
          <SwapQuotePanel>
            <button>Fee breakdown</button>
          </SwapQuotePanel>
        </SwapQuotePanelContext.Provider>
      </ThemeProvider>
    </I18nProvider>
  )
  const { rerender } = render(ticket(panel))
  expect(within(panel).getByRole('button', { name: 'Fee breakdown' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Fee breakdown' })).toBeNull()
  rerender(ticket(null))
  expect(screen.getByRole('button', { name: 'Fee breakdown' })).toBeTruthy()
  expect(panel.childElementCount).toBe(0)
})
