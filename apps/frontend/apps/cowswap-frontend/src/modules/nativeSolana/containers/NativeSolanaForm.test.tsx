import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'

import {
  fetchOphisOrderSolReserve,
  renderForm,
  solanaAddress,
  solanaConnectionAtom,
  supportsOphisProtectedSwap,
} from './solanaForm.test-utils'

import * as trade from '../services/trade.service'
import { sellAmountStateAtom, walletAssetListAtom } from '../state/assets.atoms'
import { nativeSolanaFormAtom, quoteFormAtom } from '../state/trade.atoms'
import { mockWebLocks } from '../state/webLocks.test-utils'

mockWebLocks()

const ray = '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R'
const orca = 'orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE'
const aapl = 'XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp'
const nvda = 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh'
const pyth = 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3'
const wsol = 'So11111111111111111111111111111111111111112'

it('opens inside the swap card, explains checks without selecting, and restores keyboard focus', async () => {
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ tokens: [] }) })
  renderForm()
  const form = within(screen.getByRole('form', { name: 'Solana swap' }))
  const sell = form.getByRole('button', { name: 'Sell token: SOL' })
  fireEvent.click(sell)
  const picker = within(form.getByRole('region', { name: 'You sell' }))
  const search = picker.getByRole('textbox', { name: 'Search tokens' })
  expect(document.activeElement).toBe(search)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(form.queryByRole('textbox', { name: 'Amount to sell' })).toBeNull()
  const usdc = await picker.findByRole('img', { name: /Official Circle token/ })
  fireEvent.mouseEnter(usdc)
  expect((await screen.findByRole('tooltip')).textContent).toContain('Circle lists this address for USDC on Solana.')
  fireEvent.click(usdc)
  expect(picker.getByRole('textbox')).toBe(search)
  fireEvent.keyDown(search, { key: 'Escape' })
  expect(screen.queryByRole('tooltip')).toBeNull()
  expect(form.getByRole('region', { name: 'You sell' })).toBeTruthy()
  fireEvent.keyDown(search, { key: 'Escape' })
  expect(document.activeElement).toBe(sell)
  expect(screen.queryByRole('region', { name: 'You sell' })).toBeNull()
})

it('links a pasted EURC mint to Circle when the token list is unavailable', async () => {
  global.fetch = jest.fn().mockRejectedValue(Error('offline'))
  renderForm()
  fireEvent.click(screen.getByRole('button', { name: 'Buy token: Select token' }))
  const mint = 'HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr'
  fireEvent.change(screen.getByRole('textbox', { name: 'Search tokens' }), { target: { value: mint } })
  const badge = within(await screen.findByTitle(mint)).getByRole('img', { name: /Official Circle token/ })
  fireEvent.click(badge)
  expect(screen.getByRole('tooltip').textContent).toContain('Circle lists this address for EURC on Solana.')
  expect(screen.getByRole('link', { name: 'View Circle’s token addresses' }).getAttribute('href')).toBe(
    'https://developers.circle.com/stablecoins/eurc-contract-addresses',
  )
})

it('loads the mainnet catalog on demand for both pickers and keeps selections keyed by mint', async () => {
  const tokens = [
    { address: ray, symbol: 'RAY', name: 'Raydium', decimals: 6, logoURI: 'https://untrusted.test/image' },
    { address: ray, symbol: 'Duplicate', name: 'Duplicate', decimals: 8 },
    { address: orca, symbol: 'ORCA', name: 'Orca', decimals: 6 },
    { address: aapl, symbol: 'XsbEh…LJzJp', name: 'Conflicting symbol from catalog', decimals: 8 },
    { address: nvda, symbol: 'NVDAx', name: 'NVIDIA xStock', decimals: 8 },
    { address: wsol, symbol: 'SOL', name: 'Solana', decimals: 9 },
    { address: 'invalid!', symbol: 'Invalid', name: 'Invalid', decimals: 7 },
  ]
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ tokens }) })
  const store = renderForm()
  await screen.findByRole('button', { name: 'USDC' })
  expect(global.fetch).not.toHaveBeenCalled()
  expect(
    within(screen.getByRole('button', { name: 'Sell token: SOL' })).getByRole('img', { name: /Native currency/ }),
  ).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Buy token: Select token' }))
  await screen.findByTitle(orca)
  const stock = screen.getByTitle(nvda)
  expect(await within(stock).findByRole('img', { name: /^xStocks\./ })).toBeTruthy()
  expect(within(screen.getByTitle(aapl)).queryByRole('img', { name: /^xStocks\./ })).toBeNull()
  expect(within(screen.getByTitle(ray)).queryByRole('img', { name: /^xStocks\./ })).toBeNull()
  expect(screen.getByTitle(ray).closest('section')?.textContent).toContain('In your wallet')
  expect(screen.getByTitle(ray).textContent).toContain('1.23')
  expect(store.get(walletAssetListAtom).find((token) => token.mint === ray)).toMatchObject({
    decimals: 2,
    symbol: 'RAY',
    icon: undefined,
  })
  expect(screen.queryByText('Duplicate')).toBeNull()
  expect(screen.queryByText('Invalid')).toBeNull()
  expect(screen.getByTitle(wsol).textContent).toContain('wSOL')
  expect(screen.queryByTitle('SOL')).toBeNull()
  fireEvent.click(stock)
  const selectedStock = await screen.findByRole('button', { name: 'Buy token: NVDAx' })
  expect(document.activeElement).toBe(selectedStock)
  expect(within(selectedStock).getByRole('img', { name: /^xStocks\./ })).toBeTruthy()
  fireEvent.click(selectedStock)
  const search = screen.getByRole('textbox', { name: 'Search tokens' })
  fireEvent.change(search, { target: { value: 'RaYdIuM' } })
  fireEvent.click(screen.getByTitle(ray))
  expect(await screen.findByRole('button', { name: 'Buy token: RAY' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'ORCA' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Sell token: SOL' }))
  const dialog = within(screen.getByRole('region', { name: 'You sell' }))
  expect(dialog.queryByTitle(ray)).toBeNull()
  fireEvent.change(dialog.getByRole('textbox'), { target: { value: orca } })
  fireEvent.click(dialog.getByTitle(orca))
  expect(await screen.findByRole('button', { name: 'Sell token: ORCA' })).toBeTruthy()
  expect(global.fetch).toHaveBeenCalledTimes(1)
})

it('lets a user browse beyond the first page and select a mint without searching', async () => {
  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
  const tokens = [...alphabet].map((letter, index) => ({
    address: '1'.repeat(30) + '6' + letter,
    symbol: 'T' + index,
    name: 'Token ' + index,
    decimals: 6,
  }))
  const last = tokens[tokens.length - 1]
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ tokens }) })
  renderForm()
  fireEvent.click(screen.getByRole('button', { name: 'Buy token: Select token' }))
  const more = await screen.findByRole('button', { name: 'Show more tokens' })
  expect(screen.queryByTitle(last.address)).toBeNull()
  fireEvent.click(more)
  fireEvent.click(await screen.findByTitle(last.address))
  expect(await screen.findByRole('button', { name: 'Buy token: ' + last.symbol })).toBeTruthy()
})

it('keeps the presets and manual mint entry usable when the catalog is down', async () => {
  global.fetch = jest.fn().mockRejectedValue(Error('offline'))
  renderForm()
  fireEvent.click(screen.getByRole('button', { name: 'Buy token: Select token' }))
  expect(await screen.findByText(/full token list is unavailable/)).toBeTruthy()
  const dialog = within(screen.getByRole('region', { name: 'You buy' }))
  for (const symbol of ['JUP', 'BONK', 'JitoSOL']) expect(dialog.getByText(symbol)).toBeTruthy()
  fireEvent.change(dialog.getByRole('textbox'), { target: { value: solanaAddress(pyth) } })
  expect(within(dialog.getByTitle(pyth)).queryByRole('img', { name: /^xStocks\./ })).toBeNull()
  fireEvent.click(dialog.getByTitle(pyth))
  const selected = await screen.findByRole('button', { name: 'Buy token: HZ1Jo…QBCt3' })
  fireEvent.click(selected)
  const picker = within(screen.getByRole('region', { name: 'You buy' }))
  fireEvent.change(picker.getByRole('textbox'), { target: { value: nvda } })
  const stock = picker.getByTitle(nvda)
  expect(await within(stock).findByRole('img', { name: /^xStocks\./ })).toBeTruthy()
  fireEvent.click(stock)
  const selectedStock = await screen.findByRole('button', { name: 'Buy token: Xsc9q…x9qEh' })
  expect(within(selectedStock).getByRole('img', { name: /^xStocks\./ })).toBeTruthy()
})

it('applies whole-atom presets, reserves live SOL costs and disables them when the wallet disconnects', async () => {
  const store = renderForm()
  const max = screen.getByRole('button', { name: 'Max' })
  const quarter = screen.getByRole('button', { name: '25%' })
  expect(max.hasAttribute('disabled')).toBe(true)
  fireEvent.click(await screen.findByRole('button', { name: 'USDC' }))
  await waitFor(() => expect(max.hasAttribute('disabled')).toBe(false))
  fireEvent.click(max)
  expect(store.get(nativeSolanaFormAtom).amount).toBe('0.000175952')
  fireEvent.click(quarter)
  expect(store.get(nativeSolanaFormAtom).amount).toBe('0.000043988')
  act(() => store.set(nativeSolanaFormAtom, (form) => ({ ...form, sellMint: ray, amount: '' })))
  fireEvent.click(quarter)
  expect(store.get(nativeSolanaFormAtom).amount).toBe('0.3')
  fireEvent.click(screen.getByRole('button', { name: '50%' }))
  expect(store.get(nativeSolanaFormAtom).amount).toBe('0.61')
  fireEvent.click(max)
  expect(store.get(nativeSolanaFormAtom).amount).toBe('1.23')
  await act(async () => store.set(solanaConnectionAtom, null))
  expect(screen.getByRole('button', { name: 'Max' }).hasAttribute('disabled')).toBe(true)
})

it('retries a failed SOL reserve estimate on Refresh balance and keeps manual entry available', async () => {
  const reserve = jest.mocked(fetchOphisOrderSolReserve)
  let recover: (lamports: bigint) => void = () => undefined
  reserve
    .mockClear()
    .mockRejectedValueOnce(Error('RPC unavailable'))
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          recover = resolve
        }),
    )
  const store = renderForm()
  const max = screen.getByRole('button', { name: 'Max' })
  const refresh = screen.getByRole('button', { name: 'Refresh balance' })
  fireEvent.click(await screen.findByRole('button', { name: 'USDC' }))
  await waitFor(() => {
    expect(reserve).toHaveBeenCalledTimes(1)
    expect(refresh.hasAttribute('disabled')).toBe(false)
  })
  expect(max.hasAttribute('disabled')).toBe(true)
  fireEvent.click(refresh)
  await waitFor(() => expect(reserve).toHaveBeenCalledTimes(2))
  fireEvent.change(screen.getByRole('textbox', { name: 'Amount to sell' }), { target: { value: '0.0001' } })
  expect(store.get(nativeSolanaFormAtom).amount).toBe('0.0001')
  await act(async () => {
    recover(2646600n)
  })
  await waitFor(() => expect(max.hasAttribute('disabled')).toBe(false))
  fireEvent.click(max)
  expect(store.get(nativeSolanaFormAtom).amount).toBe('0.000175952')
})

it('defaults eligible quotes to protection, reserves the tip and remembers an opt-out across reloads', async () => {
  const usdc = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
  const context = trade.nativeSolanaContext
  jest.spyOn(trade, 'nativeSolanaContext').mockImplementation(async (config) => ({
    ...(await context(config)),
    walletAtomic: true,
    jitoProtection: true,
  }))
  const wallet = jest.mocked(supportsOphisProtectedSwap)
  wallet.mockReturnValue(true)
  const load = jest.spyOn(trade, 'loadNativeSolanaQuote').mockRejectedValue(Error('Quote unavailable'))
  const checkbox = { name: 'Sandwich protection via Jito (0.00001 SOL tip)' }
  const input = { sellMint: 'SOL', buyMint: usdc, amount: '0.00001', slippageBps: 50 }
  try {
    let store = renderForm()
    act(() => store.set(nativeSolanaFormAtom, input))
    const setting = await screen.findByRole<HTMLInputElement>('checkbox', checkbox)
    expect(setting.checked).toBe(true)
    await waitFor(() => expect(load.mock.lastCall?.[2].jitoProtection).toBe(true))
    const { getOphisNativeSellFeeCap } = jest.requireMock<typeof import('@ophis/solana-sdk')>('@ophis/solana-sdk')
    const fixedReserve = (): bigint => {
      const { reserve, spendable } = store.get(sellAmountStateAtom)
      return reserve! - getOphisNativeSellFeeCap(spendable!, solanaAddress(usdc))
    }
    const protectedReserve = fixedReserve()
    fireEvent.click(setting)
    await waitFor(() => expect(load.mock.lastCall?.[2].jitoProtection).toBe(false))
    expect(protectedReserve).toBe(fixedReserve() + 10_000n)
    fireEvent.click(await screen.findByRole('button', { name: 'Refresh quote' }))
    await waitFor(() => expect(load).toHaveBeenCalledTimes(3))
    expect(load.mock.lastCall?.[2].jitoProtection).toBe(false)
    act(() => store.set(nativeSolanaFormAtom, { ...input, buyMint: ray }))
    expect(screen.queryByRole('checkbox', checkbox)).toBeNull()
    expect(store.get(quoteFormAtom).jitoProtection).toBe(false)
    cleanup()
    store = renderForm()
    act(() => store.set(nativeSolanaFormAtom, input))
    const restored = await screen.findByRole<HTMLInputElement>('checkbox', checkbox)
    expect(restored.checked).toBe(false)
    fireEvent.click(restored)
    expect(store.get(quoteFormAtom).jitoProtection).toBe(true)
    wallet.mockReturnValue(false)
    act(() => store.set(solanaConnectionAtom, { ...store.get(solanaConnectionAtom)! }))
    expect(screen.queryByRole('checkbox', checkbox)).toBeNull()
    expect(store.get(quoteFormAtom).jitoProtection).toBe(false)
  } finally {
    wallet.mockReturnValue(false)
    localStorage.removeItem('ophisSolanaJitoProtection:v0')
  }
})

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
