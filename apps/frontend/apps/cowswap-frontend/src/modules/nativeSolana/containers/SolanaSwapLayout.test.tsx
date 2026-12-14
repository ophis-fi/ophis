import { act, fireEvent, screen, within } from '@testing-library/react'

import { renderForm, selectUsdcToReceive } from './solanaForm.test-utils'

import { mainnetUsdc } from '../services/assets.service'
import * as sunrise from '../services/sunrise.service'
import { nativeSolanaFormAtom } from '../state/trade.atoms'

const { WRAPPED_SOL_MINT } = jest.requireMock<typeof import('@ophis/solana-sdk')>('@ophis/solana-sdk')

it('centers a connected SOL swap between the chart and quote route, tracking both directions', async () => {
  const match = window.matchMedia
  jest
    .spyOn(window, 'matchMedia')
    .mockImplementation((query) => ({ ...match(query), matches: query === '(min-width: 1100px)' }))
  const stock = jest.spyOn(sunrise, 'fetchSunriseStock')
  renderForm(jest.fn(), true)
  const form = screen.getByRole('form', { name: 'Solana swap' })
  const chart = await screen.findByLabelText('Price chart')
  const details = screen.getByLabelText('Swap route and quote')
  expect(chart.nextElementSibling?.contains(form)).toBe(true)
  expect(details.previousElementSibling?.contains(form)).toBe(true)
  expect(chart.textContent).toBe(WRAPPED_SOL_MINT + ' / ' + mainnetUsdc.mint)
  expect(within(details).getByText('Quote route')).toBeTruthy()
  expect(within(details).getByText('Solvers')).toBeTruthy()
  expect(within(details).getByText('0.5%')).toBeTruthy()
  expect(within(details).queryByRole('link')).toBeNull()
  expect(screen.queryByText('Test wallet')).toBeNull()
  expect(screen.queryByText('Disconnect wallet')).toBeNull()
  expect(within(form).getByText('Refresh balance')).toBeTruthy()
  await selectUsdcToReceive()
  const currentDetails = screen.getByLabelText('Swap route and quote')
  expect(within(currentDetails).getByTitle(mainnetUsdc.mint).textContent).toBe('USDC')
  fireEvent.click(within(form).getByRole('button', { name: 'Reverse tokens' }))
  expect(screen.getByLabelText('Price chart').textContent).toBe(mainnetUsdc.mint + ' / ' + WRAPPED_SOL_MINT)
  expect(currentDetails.textContent).toContain('USDC→SOL')
  expect(stock).not.toHaveBeenCalled()
})

it('keeps the typed amount and custom mint across the three mobile views without stale solver data', async () => {
  const store = renderForm()
  const mint = '8'.repeat(43)
  act(() =>
    store.set(nativeSolanaFormAtom, {
      ...store.get(nativeSolanaFormAtom),
      sellMint: mint,
      buyMint: 'SOL',
      amount: '12',
    }),
  )
  expect(screen.queryByLabelText('Swap route and quote')).toBeNull()
  expect(screen.queryByLabelText('Price chart')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Chart' }))
  expect((await screen.findByLabelText('Price chart')).textContent).toBe(mint + ' / ' + WRAPPED_SOL_MINT)
  fireEvent.click(screen.getByRole('button', { name: 'Details' }))
  const details = within(screen.getByLabelText('Swap route and quote'))
  expect(details.getByTitle(mint).textContent).toContain('88888…88888')
  expect(details.getByText('Awaiting a quote for this order.')).toBeTruthy()
  expect(details.queryByText('Decimals')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Swap form' }))
  expect(screen.getByLabelText('Amount to sell')).toHaveProperty('value', '12')
})

it.each([
  ['SOL', WRAPPED_SOL_MINT, WRAPPED_SOL_MINT + ' / ' + mainnetUsdc.mint],
  [mainnetUsdc.mint, '', mainnetUsdc.mint + ' / '],
])('avoids a self-pair for %s and %s', async (sellMint, buyMint, expected) => {
  const store = renderForm()
  act(() => store.set(nativeSolanaFormAtom, { ...store.get(nativeSolanaFormAtom), sellMint, buyMint }))
  fireEvent.click(screen.getByRole('button', { name: 'Chart' }))
  expect((await screen.findByLabelText('Price chart')).textContent).toBe(expected)
})
