import { createStore, Provider } from 'jotai'

import { setupI18n } from '@lingui/core'
import { I18nProvider } from '@lingui/react'
import { fireEvent, render, screen } from '@testing-library/react'

import { WalletTransfers } from './WalletTransfers.container'

jest.mock('entities/solana', () => ({ OPHIS_SOLANA_CONFIG: { chain: 'solana:mainnet' } }))
jest.mock('../services/assets.service', () => ({ shortMint: (mint: string) => mint }))
jest.mock('@ophis/solana-sdk', () => ({}), { virtual: true })

it('loads transfers on demand, follows even an empty page and clears history when the wallet changes', async () => {
  const store = createStore()
  const i18n = setupI18n({ locale: 'en', messages: { en: {} } })
  const view = (address: string) => (
    <Provider store={store}>
      <I18nProvider i18n={i18n}>
        <WalletTransfers key={address} address={address} />
      </I18nProvider>
    </Provider>
  )
  const owner = '1'.repeat(32)
  const tx = '2'.repeat(88)
  const fetcher = jest.spyOn(globalThis, 'fetch')
  const reply = (data: unknown[], next: string | null) =>
    new Response(JSON.stringify({ data, pagination: { next_page_token: next } }))
  try {
    fetcher
      .mockResolvedValueOnce(reply([], 'older'))
      .mockResolvedValueOnce(
        reply(
          [
            {
              transaction_hash: tx,
              block_timestamp: '2026-11-20T10:00:00.000Z',
              direction: 'in',
              from_address: 'sender',
              to_address: owner,
              transfer_type: 'spl',
              token_address: 'mint',
              token_symbol: 'TEST',
              token_decimals: 4,
              amount_raw: '9007199254740993001',
              amount_usd: 12.34,
            },
          ],
          null,
        ),
      )
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockResolvedValueOnce(reply([], null))
    const { rerender } = render(view(owner))
    expect(fetcher).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Wallet transfers' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Older transfers' }))
    expect(await screen.findByTitle(/900719925474099\.3001/)).toBeTruthy()
    expect(screen.getByText(/\$12\.34/)).toBeTruthy()
    expect(screen.getByRole('link', { name: 'View transaction' }).getAttribute('href')).toBe(
      'https://explorer.solana.com/tx/' + tx,
    )
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      '/api/solana-wallet-transfers?address=' + owner,
      '/api/solana-wallet-transfers?address=' + owner + '&cursor=older',
    ])
    rerender(view('2'.repeat(32)))
    expect(screen.queryByText('TEST')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Wallet transfers' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('No transfers found.')).toBeTruthy()
  } finally {
    fetcher.mockRestore()
  }
})
