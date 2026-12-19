import type { ReactElement } from 'react'

import { i18n } from '@lingui/core'
import { I18nProvider } from '@lingui/react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { SwapQuotePanelContext } from 'ophis/mobile/swapQuotePanel.context'
import { ThemeProvider } from 'styled-components/macro'
import { getCowswapTheme } from 'theme'

import { SwapQuotePanel } from './SwapQuotePanel.container'

jest.mock('modules/usdAmount', () => ({ useUsdAmount: () => ({ value: null }) }))
jest.mock('cowSdk', () => ({ solverRegistryEnvironment: (): string => 'prod' }))
jest.mock('./useSettledPair', () => ({ useSettledPair: jest.fn() }))
jest.mock('@cowprotocol/tokens', () => ({ TokenLogo: () => null }))
jest.mock('common/hooks/useSolversInfo', () => ({ useSolversInfo: (): Record<string, never> => ({}) }))

it('moves the quote into the desktop panel and returns it to the ticket when the panel closes', () => {
  const panel = document.createElement('div')
  const ticket = (target: HTMLDivElement | null): ReactElement => (
    <I18nProvider i18n={i18n}>
      <ThemeProvider theme={getCowswapTheme(false)}>
        <SwapQuotePanelContext.Provider value={target}>
          <SwapQuotePanel provider={<span>Satora</span>}>
            {({ open, toggle }) => (
              <button aria-expanded={open} onClick={toggle}>
                Fee breakdown
              </button>
            )}
          </SwapQuotePanel>
        </SwapQuotePanelContext.Provider>
      </ThemeProvider>
    </I18nProvider>
  )
  const { rerender } = render(ticket(panel))
  const route = within(panel).getByRole('heading', { name: 'Route' }).closest('section')
  expect(route?.contains(within(panel).getByText('Satora'))).toBe(true)
  expect(screen.queryByText('Satora')).toBeNull()
  expect(within(panel).getByRole('button', { name: 'Fee breakdown' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Fee breakdown' })).toBeNull()
  fireEvent.click(within(panel).getByRole('button', { name: 'Fee breakdown' }))
  rerender(ticket(null))
  expect(screen.getByRole('button', { name: 'Fee breakdown' }).getAttribute('aria-expanded')).toBe('true')
  expect(panel.childElementCount).toBe(0)
  expect(screen.queryByText('Satora')).toBeNull()
})
