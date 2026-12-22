import type { ReactElement } from 'react'

import { OrderKind } from '@cowprotocol/cow-sdk'
import { CurrencyAmount, Token } from '@cowprotocol/currency'

import { i18n } from '@lingui/core'
import { I18nProvider } from '@lingui/react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { SwapQuotePanelContext } from 'ophis/mobile/swapQuotePanel.context'
import { ThemeProvider } from 'styled-components/macro'
import { getCowswapTheme } from 'theme'

import { SwapQuotePanel } from './SwapQuotePanel.container'

import { WalletBridgeQuote } from '../SwapWidget/WalletBridgeQuote.container'

jest.mock('@cowprotocol/wallet', () => ({ useWalletInfo: () => ({}) }))
jest.mock('legacy/state/application/hooks', () => ({ useToggleWalletModal: () => jest.fn() }))
jest.mock('modules/trade', () => ({ NetReceivedRowContent: () => null }))
jest.mock('modules/tradeFormValidation', () => ({ TradeFormBlankButton: () => null }))
jest.mock('common/pure/RateInfo', () => ({ RateInfo: () => null }))
jest.mock('common/pure/ToggleArrow', () => ({ ToggleArrow: () => null }))
jest.mock('common/pure/Modal', () => ({ CowModal: () => null }))
jest.mock('common/pure/NewModal', () => ({ NewModal: () => null }))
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

it.each(['Circle CCTP', 'TENET'])('expands %s fee details and offers route comparison', (provider) => {
  const input = new Token(1, '0x' + '1'.repeat(40), 6, 'USDC')
  const output = new Token(42161, '0x' + '2'.repeat(40), 6, 'USDC')
  const amount = CurrencyAmount.fromRawAmount(input, '50000000')
  const received = CurrencyAmount.fromRawAmount(output, '49900000')
  const compare = jest.fn()
  render(
    <I18nProvider i18n={i18n}>
      <ThemeProvider theme={getCowswapTheme(false)}>
        <WalletBridgeQuote
          selection={{
            input,
            output,
            amount,
            enabled: true,
            recipient: null,
            recipientAddress: null,
            orderKind: OrderKind.SELL,
          }}
          provider={provider}
          busy={false}
          pending={false}
          insufficient={false}
          onCompare={compare}
          preview={{
            output: received,
            usdValue: null,
            fee: '0.1 USDC',
            tooltip: 'Gas is paid separately',
            failed: false,
            loading: false,
            rateInfoParams: {
              chainId: 1,
              inputCurrencyAmount: amount,
              outputCurrencyAmount: received,
              activeRateFiatAmount: null,
              invertedActiveRateFiatAmount: null,
            },
          }}
        >
          {null}
        </WalletBridgeQuote>
      </ThemeProvider>
    </I18nProvider>,
  )
  const toggle = screen.getByText(provider).closest('[aria-expanded]')
  expect(toggle?.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(screen.getByText(provider))
  expect(toggle?.getAttribute('aria-expanded')).toBe('true')
  expect(screen.getByText('0.1 USDC')).toBeTruthy()
  fireEvent.click(screen.getByText('Compare other routes'))
  expect(compare).toHaveBeenCalledTimes(1)
})
