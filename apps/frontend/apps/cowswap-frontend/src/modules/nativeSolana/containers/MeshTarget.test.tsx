import { act, fireEvent, screen } from '@testing-library/react'

import { renderForm } from './solanaForm.test-utils'

import { nativeSolanaFormAtom } from '../state/trade.atoms'

it.each([
  [1, 'Ethereum'],
  [42161, 'Arbitrum'],
] as const)('uses the existing USDT picker for %s and exits on a local selection', async (chain, name) => {
  const store = renderForm()
  expect(screen.queryByText(/TENET/)).toBeNull()
  const buy = (): void => {
    fireEvent.click(screen.getByRole('button', { name: /Buy token:/ }))
  }
  buy()
  expect(screen.queryByText('Other networks')).toBeNull()
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'Search tokens' }), { key: 'Escape' })
  act(() =>
    store.set(nativeSolanaFormAtom, {
      ...store.get(nativeSolanaFormAtom),
      sellMint: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
      amount: '7',
    }),
  )
  buy()
  fireEvent.click(await screen.findByText(name))
  expect(screen.getByText('Review route ' + chain)).toBeTruthy()
  expect(screen.getByRole('textbox', { name: 'Amount to sell' })).toHaveProperty('value', '7')
  expect(store.get(nativeSolanaFormAtom).buyMint).toBe('')
  buy()
  fireEvent.click(await screen.findByTitle('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'))
  expect(screen.queryByText(/Review route/)).toBeNull()
  expect(screen.getByRole('button', { name: 'Buy token: USDC' })).toBeTruthy()
})
