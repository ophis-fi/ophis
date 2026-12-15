import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { queryClientAtom } from 'jotai-tanstack-query'

import { renderForm, solanaConnectionAtom } from './solanaForm.test-utils'

import { mainnetUsdc } from '../services/assets.service'
import * as sunrise from '../services/sunrise.service'
import * as trading from '../services/sunriseTrade.service'
import * as native from '../services/trade.service'
import { nativeSolanaFormAtom } from '../state/trade.atoms'

const stock = {
  mint: 'SPCXxcqXj6e5dJDVNovHN8744zkbhM2bYudU45BimGb',
  name: 'SpaceX - Backpack Securities',
  symbol: 'SPCX',
  decimals: 8,
}
const other = { mint: '8'.repeat(43), name: 'Example token', symbol: stock.symbol, decimals: 6 }

async function openPicker(side: 'sell' | 'buy' = 'buy'): Promise<HTMLElement> {
  fireEvent.click(screen.getByRole('button', { name: new RegExp(side + ' token:', 'i') }))
  return screen.findByRole('textbox', { name: 'Search tokens' })
}

function setup(): ReturnType<typeof renderForm> {
  jest.spyOn(sunrise, 'sunriseAvailable').mockResolvedValue(true)
  jest.spyOn(sunrise, 'fetchSunriseMarkets').mockResolvedValue({ markets: [stock], defaultMint: stock.mint })
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({
      tokens: [
        { ...other, address: other.mint, listedOn: 'Sunrise' },
        { ...other, name: 'Duplicate listing', address: stock.mint },
      ],
    }),
  })
  return renderForm(jest.fn(), true)
}

it('mixes regular tokens and stock listings, deduplicates by mint and preserves the other leg', async () => {
  const store = setup()
  const price = jest.spyOn(sunrise, 'fetchSunrisePreview')
  await act(async () => store.set(solanaConnectionAtom, null))
  fireEvent.change(screen.getByLabelText('Amount to sell'), { target: { value: '12' } })
  const trigger = screen.getByRole('button', { name: 'Buy token: Select token' })
  const search = await openPicker()
  await screen.findByText(stock.name, { exact: false })
  expect(screen.queryByRole('button', { name: 'Stocks' })).toBeNull()
  expect(screen.getAllByTitle(stock.mint)).toHaveLength(1)
  expect(screen.getByTitle(mainnetUsdc.mint)).toBeTruthy()
  fireEvent.change(search, { target: { value: stock.symbol } })
  const stockBadge = { name: /^Listed on Sunrise\. Backpack Securities issued this tokenized stock/ }
  const stockRow = within(screen.getByTitle(stock.mint))
  expect(stockRow.getByRole('img', stockBadge)).toBeTruthy()
  fireEvent.click(stockRow.getByText('Sunrise'))
  expect(screen.getByRole('tooltip').textContent).toContain('Sunrise lists this Solana address for SPCX.')
  expect(screen.getByRole('link', { name: 'View listing on Sunrise' }).getAttribute('href')).toBe(
    'https://app.sunrise.xyz/tokens/' + stock.mint,
  )
  expect(within(screen.getByTitle(other.mint)).queryByRole('img', stockBadge)).toBeNull()
  fireEvent.keyDown(search, { key: 'Escape' })
  expect(screen.queryByRole('tooltip')).toBeNull()
  fireEvent.change(search, { target: { value: 'sunrise' } })
  expect(screen.queryByTitle(other.mint)).toBeNull()
  fireEvent.click(screen.getByTitle(stock.mint))
  expect(document.activeElement).toBe(trigger)
  expect(screen.getByRole('button', { name: 'Buy token: SPCX Sunrise' })).toBe(trigger)
  expect(within(trigger).getByRole('img', stockBadge)).toBeTruthy()
  expect(store.get(nativeSolanaFormAtom)).toMatchObject({ sellMint: 'SOL', buyMint: stock.mint, amount: '12' })
  expect(screen.queryByText('Disconnect wallet')).toBeNull()
  expect(screen.queryByText('Test wallet')).toBeNull()
  expect(screen.queryByText('Check a Sunrise order')).toBeNull()
  expect(screen.queryByText('My Sunrise orders')).toBeNull()
  const details = jest.spyOn(sunrise, 'fetchSunriseStock').mockRejectedValue(Error('unavailable'))
  expect(screen.queryByText('Stock details')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Details' }))
  expect(screen.getByRole('img', { name: 'Sunrise' }).getAttribute('src')).toBe('/logos/sunrise-lockup-white.svg')
  expect(await screen.findByText('Stock details are unavailable.')).toBeTruthy()
  expect(details).toHaveBeenCalledWith(stock.mint, expect.anything())
  fireEvent.click(screen.getByRole('button', { name: 'Swap form' }))
  expect(screen.getByLabelText('Amount to sell')).toHaveProperty('value', '12')
  expect(price).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Use USDC' }))
  expect(store.get(nativeSolanaFormAtom)).toMatchObject({ sellMint: mainnetUsdc.mint, buyMint: stock.mint, amount: '' })
  const pickAgain = await openPicker()
  fireEvent.change(pickAgain, { target: { value: other.mint } })
  fireEvent.click(screen.getByTitle(other.mint))
  expect(screen.getByLabelText('Swap views')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Details' }))
  expect(within(screen.getByLabelText('Swap route and quote')).getByTitle(other.mint)).toBeTruthy()
  expect(screen.queryByLabelText('Stock details')).toBeNull()
  expect(details).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole('button', { name: 'Get Sunrise price' })).toBeNull()
})

it('prices both directions inside the normal form and keeps an edited amount when the receive mint changes', async () => {
  const store = setup()
  const price = jest.spyOn(sunrise, 'fetchSunrisePreview').mockResolvedValue({
    fromAmount: '99000000',
    toAmount: '75000000',
    refreshAt: Date.now() + 60_000,
  })
  await act(async () => store.set(solanaConnectionAtom, null))
  await openPicker()
  fireEvent.click(await screen.findByTitle(stock.mint))
  fireEvent.click(screen.getByRole('button', { name: 'Use USDC' }))
  const form = within(screen.getByRole('form', { name: 'Solana swap' }))
  fireEvent.change(form.getByLabelText('Amount to sell'), { target: { value: '100' } })
  expect(await form.findByText('0.75')).toBeTruthy()
  expect(form.getByText('Sunrise price preview')).toBeTruthy()
  expect(form.getByText('Quoted input · 99 USDC')).toBeTruthy()
  expect(price).toHaveBeenLastCalledWith(stock.mint, 'buy', '100000000', expect.anything())
  fireEvent.click(form.getByRole('button', { name: 'Reverse tokens' }))
  expect(form.getByRole('button', { name: 'Sell token: SPCX Sunrise' })).toBeTruthy()
  expect(form.queryByText('Sunrise price preview')).toBeNull()
  expect(form.getByRole('button', { name: 'Enter an amount' }).hasAttribute('disabled')).toBe(true)
  expect(form.queryByRole('button', { name: /^(SOL|USDC|USDT|wSOL)$/ })).toBeNull()
  expect(form.getByRole('button', { name: '25%' }).hasAttribute('disabled')).toBe(true)
  expect(store.get(nativeSolanaFormAtom)).toMatchObject({ sellMint: stock.mint, buyMint: mainnetUsdc.mint, amount: '' })
  price.mockResolvedValue({ fromAmount: '25000000', toAmount: '42500000', refreshAt: Date.now() + 60_000 })
  fireEvent.change(form.getByLabelText('Amount to sell'), { target: { value: '0.25' } })
  expect(await form.findByText('42.5')).toBeTruthy()
  expect(price).toHaveBeenLastCalledWith(stock.mint, 'sell', '25000000', expect.anything())
  await openPicker()
  fireEvent.click(screen.getByTitle(other.mint))
  expect(store.get(nativeSolanaFormAtom).amount).toBe('0.25')
  expect(form.queryByRole('link', { name: 'Open Sunrise to trade' })).toBeNull()
})

it('aborts stale prices and surfaces the provider error for the current amount', async () => {
  const store = setup()
  let finish!: (value: sunrise.SunrisePreview) => void
  const getPrice = jest
    .spyOn(sunrise, 'fetchSunrisePreview')
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    .mockRejectedValueOnce(Error('market_closed'))
  await act(async () => store.set(solanaConnectionAtom, null))
  await openPicker('sell')
  fireEvent.click(await screen.findByTitle(stock.mint))
  fireEvent.click(screen.getByRole('button', { name: 'Use USDC' }))
  const amount = screen.getByLabelText('Amount to sell')
  fireEvent.change(amount, { target: { value: '1' } })
  await waitFor(() => expect(getPrice).toHaveBeenCalledTimes(1))
  const signal = getPrice.mock.calls[0][3]
  fireEvent.change(amount, { target: { value: '2' } })
  expect(signal.aborted).toBe(true)
  await act(async () => finish({ fromAmount: '100000000', toAmount: '120000000', refreshAt: Date.now() + 10000 }))
  expect(screen.queryByText('Sunrise price preview')).toBeNull()
  expect(await screen.findByText('The stock market is closed.')).toBeTruthy()
  expect(screen.queryByRole('link', { name: 'Open Sunrise to trade' })).toBeNull()
})

it('uses the normal Solana quote for a connected wallet before offering a Sunrise preview', async () => {
  const store = setup()
  const load = jest.spyOn(native, 'loadNativeSolanaQuote').mockRejectedValue(Error('No native route'))
  const price = jest
    .spyOn(sunrise, 'fetchSunrisePreview')
    .mockResolvedValue({ fromAmount: '1000000', toAmount: '100000000', refreshAt: Date.now() + 60000 })
  await openPicker()
  fireEvent.click(await screen.findByTitle(stock.mint))
  // Supply a known input balance in the same query cache used by the swap.
  await act(async () => {
    store.get(queryClientAtom).setQueryData(
      ['solana-wallet-assets', 'mainnet', '11111111111111111111111111111111'],
      [
        { mint: '11111111111111111111111111111111', atoms: 1000000000n, decimals: 9 },
        { mint: mainnetUsdc.mint, atoms: 10000000n, decimals: 6 },
      ],
    )
  })
  fireEvent.click(screen.getByRole('button', { name: 'Use USDC' }))
  fireEvent.change(screen.getByLabelText('Amount to sell'), { target: { value: '1' } })
  await waitFor(() => expect(load).toHaveBeenCalled())
  expect(await screen.findByRole('link', { name: 'Open Sunrise to trade' })).toBeTruthy()
  expect(load.mock.invocationCallOrder[0]).toBeLessThan(price.mock.invocationCallOrder[0])
  load.mockImplementationOnce(
    async (_config, connection, form) =>
      ({
        connection,
        form,
        buy: { decimals: stock.decimals },
        quote: { expiration: new Date(Date.now() + 60_000).toISOString(), quote: { buyAmount: '97500000' } },
      }) as native.NativeSolanaReview,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Refresh quote' }))
  expect(await screen.findByText('0.975')).toBeTruthy()
  expect(
    within(screen.getByRole('form', { name: 'Solana swap' }))
      .getByRole('button', { name: 'Swap' })
      .hasAttribute('disabled'),
  ).toBe(false)
  expect(screen.queryByRole('link', { name: 'Open Sunrise to trade' })).toBeNull()
})

it.each(['sunriseAvailable', 'fetchSunriseMarkets'] as const)(
  'keeps the picker usable and retries when %s fails',
  async (source) => {
    const store = setup()
    jest.mocked(sunrise[source]).mockRejectedValueOnce(Error('unavailable'))
    await act(async () => store.set(solanaConnectionAtom, null))
    await openPicker()
    expect(await screen.findByText('Sunrise stocks could not be loaded.')).toBeTruthy()
    expect(screen.getByTitle(mainnetUsdc.mint)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByText(stock.name, { exact: false })
    expect(screen.getAllByTitle(stock.mint)).toHaveLength(1)
  },
)

it('places the stock/USDC chart and stock details outside the desktop form on either trade side', async () => {
  const match = window.matchMedia
  jest
    .spyOn(window, 'matchMedia')
    .mockImplementation((query) => ({ ...match(query), matches: query === '(min-width: 1100px)' }))
  setup()
  jest.spyOn(sunrise, 'fetchSunriseStock').mockResolvedValue({
    mint: stock.mint,
    ticker: stock.symbol,
    currency: 'USD',
    exchange: 'Example Exchange',
    marketCap: 1000000,
    earnings: null,
    shares: null,
    dividend: null,
  })
  await openPicker('sell')
  fireEvent.click(await screen.findByTitle(stock.mint))
  const form = screen.getByRole('form', { name: 'Solana swap' })
  const chart = await screen.findByLabelText('Price chart')
  const details = screen.getByLabelText('Stock details')
  expect(chart.textContent).toBe(stock.mint + ' / ' + mainnetUsdc.mint)
  expect(chart.nextElementSibling?.contains(form)).toBe(true)
  expect(details.previousElementSibling?.contains(form)).toBe(true)
  expect(await within(details).findByText('Example Exchange')).toBeTruthy()
  expect(screen.queryByText('Disconnect wallet')).toBeNull()
  expect(screen.queryByText('Test wallet')).toBeNull()
  expect(screen.queryByText('Check a Sunrise order')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Use USDC' }))
  fireEvent.click(screen.getByRole('button', { name: 'Reverse tokens' }))
  expect(screen.getByLabelText('Price chart').textContent).toBe(stock.mint + ' / ' + mainnetUsdc.mint)
})

it.each(['rejected', 'contact_support', 'check_receipt', 'disconnect', 'expired', 'refresh-failed'] as const)(
  'reviews the exact wallet order and handles %s',
  async (status) => {
    const store = setup()
    jest
      .mocked(sunrise.fetchSunriseMarkets)
      .mockResolvedValue({ markets: [{ ...stock, decimals: 6 }], defaultMint: stock.mint })
    const owner = store.get(solanaConnectionAtom)!
    const connection = {
      account: { ...owner.account, features: ['solana:signTransaction'] },
      wallet: {
        ...owner.wallet,
        features: { 'solana:signTransaction': { supportedTransactionVersions: [1], signTransaction: jest.fn() } },
      },
    } as unknown as typeof owner
    await act(async () => store.set(solanaConnectionAtom, connection))
    jest.spyOn(native, 'loadNativeSolanaQuote').mockRejectedValue(Error('No native route'))
    jest
      .spyOn(sunrise, 'fetchSunrisePreview')
      .mockResolvedValue({ canTrade: true, fromAmount: '1000000', toAmount: '12000', refreshAt: Date.now() + 10000 })
    const prepare = jest.spyOn(trading, 'prepareStockTrade').mockResolvedValue({
      terms: {
        trader: owner.account.address,
        mint: stock.mint,
        direction: 'buy',
        fromAmount: '990000',
        multiplier: 1,
        toAmount: '11000',
      },
      quote: { expiresAt: new Date(Date.now() + 10000).toISOString() },
      priority: 30000n,
    } as trading.StockOffer)
    const transaction = '3'.repeat(88)
    const lookup = jest.spyOn(sunrise, 'fetchSunriseOrders').mockRejectedValue(Error('unavailable'))
    if (status === 'refresh-failed')
      lookup.mockResolvedValueOnce([
        {
          orderId: 'old',
          transaction,
          status: 'OPEN',
          delivered: null,
          returned: null,
        },
      ])
    const submit = jest
      .spyOn(trading, 'submitStockTrade')
      .mockImplementation(async (_offer, _connection, _current, remember) => {
        if (status === 'disconnect') throw Error('Should never sign')
        if (status === 'expired') throw Error('quote_expired')
        remember(transaction)
        return { status: status === 'refresh-failed' ? 'check_receipt' : status, transaction, requestId: 'ref-123' }
      })
    await openPicker()
    fireEvent.click(await screen.findByTitle(stock.mint))
    await act(async () => {
      store.get(queryClientAtom).setQueryData(
        ['solana-wallet-assets', 'mainnet', owner.account.address],
        [
          { mint: owner.account.address, atoms: 1000000000n, decimals: 9 },
          { mint: mainnetUsdc.mint, atoms: 5000000n, decimals: 6 },
        ],
      )
    })
    fireEvent.click(screen.getByRole('button', { name: 'Use USDC' }))
    fireEvent.change(screen.getByLabelText('Amount to sell'), { target: { value: '1' } })
    const review = await screen.findByRole('button', { name: 'Review Sunrise order' }, { timeout: 2500 })
    expect(prepare).not.toHaveBeenCalled()
    expect(screen.queryByText('No native route')).toBeNull()
    expect(screen.queryByRole('link', { name: 'Open Sunrise to trade' })).toBeNull()
    fireEvent.click(review)
    expect(await screen.findByText('0.99 USDC')).toBeTruthy()
    expect(screen.getByText('0.011 SPCX')).toBeTruthy()
    expect(screen.getByText('0.00003 SOL')).toBeTruthy()
    expect(submit).not.toHaveBeenCalled()
    if (status === 'disconnect') {
      await act(async () => store.set(solanaConnectionAtom, null))
      expect(screen.queryByRole('button', { name: 'Confirm in wallet' })).toBeNull()
      expect(screen.queryByText('0.99 USDC')).toBeNull()
      expect(submit).not.toHaveBeenCalled()
      return
    }
    fireEvent.click(screen.getByRole('button', { name: 'Confirm in wallet' }))
    if (status === 'expired') {
      expect(await screen.findByText(/Price expired/)).toBeTruthy()
      expect(lookup).not.toHaveBeenCalled()
      expect(screen.queryByText('View on Solana Explorer')).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Refresh quote' }))
      await waitFor(() => expect(prepare).toHaveBeenCalledTimes(2))
    } else if (status === 'rejected') expect(await screen.findByText(/Sunrise declined/)).toBeTruthy()
    else {
      if (status === 'refresh-failed') {
        expect(await screen.findByText(/Open · waiting/)).toBeTruthy()
        fireEvent.click(screen.getByRole('button', { name: 'Check order' }))
      }
      expect(
        await screen.findByText(status === 'contact_support' ? 'ref-123' : /Order status is unavailable/),
      ).toBeTruthy()
      expect(screen.getByRole('link', { name: 'View on Solana Explorer' }).getAttribute('href')).toContain(transaction)
      expect(screen.queryByText(/Checking order status/)).toBeNull()
    }
    expect(submit).toHaveBeenCalledTimes(1)
  },
)

it('sells the displayed Sunrise quantity for scaled stock balances and never sends it to native settlement', async () => {
  const store = setup()
  const owner = store.get(solanaConnectionAtom)!
  jest
    .mocked(sunrise.fetchSunriseMarkets)
    .mockResolvedValue({ markets: [{ ...stock, decimals: 6 }], defaultMint: stock.mint })
  const nativeQuote = jest.spyOn(native, 'loadNativeSolanaQuote').mockRejectedValue(Error('Unavailable'))
  const provider = jest
    .spyOn(sunrise, 'fetchSunrisePreview')
    .mockResolvedValue({ fromAmount: '2000000', toAmount: '10000000', refreshAt: Date.now() + 10000 })
  await openPicker('sell')
  fireEvent.click(await screen.findByTitle(stock.mint))
  const refresh = async (uiAmountString?: string): Promise<void> => {
    await act(async () => {
      store.get(queryClientAtom).setQueryData(
        ['solana-wallet-assets', 'mainnet', owner.account.address],
        [
          { mint: owner.account.address, atoms: 1000000000n, decimals: 9 },
          { mint: stock.mint, atoms: 1000000n, decimals: 6, uiAmountString },
        ],
      )
    })
  }
  await refresh('2')
  fireEvent.click(screen.getByRole('button', { name: 'Use USDC' }))
  expect(await screen.findByText('Wallet balance · 2 SPCX')).toBeTruthy()
  for (const [percent, amount] of [
    ['25%', '0.5'],
    ['50%', '1'],
    ['Max', '2'],
  ]) {
    fireEvent.click(screen.getByRole('button', { name: percent }))
    expect(screen.getByLabelText('Amount to sell')).toHaveProperty('value', amount)
  }
  await waitFor(() => expect(provider).toHaveBeenCalledWith(stock.mint, 'sell', '2000000', expect.anything()))
  expect(nativeQuote).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '50%' }))
  await openPicker('buy')
  fireEvent.click(await screen.findByTitle('SOL'))
  expect(screen.getByLabelText('Amount to sell')).toHaveProperty('value', '')
  fireEvent.click(screen.getByRole('button', { name: 'Max' }))
  expect(screen.getByLabelText('Amount to sell')).toHaveProperty('value', '1')
  fireEvent.click(screen.getByRole('button', { name: 'Use USDC' }))
  expect(screen.getByLabelText('Amount to sell')).toHaveProperty('value', '')
  fireEvent.click(screen.getByRole('button', { name: '50%' }))
  await refresh()
  expect(await screen.findByText('Wallet balance · 1 SPCX')).toBeTruthy()
  expect(screen.getByLabelText('Amount to sell')).toHaveProperty('value', '')
  fireEvent.click(screen.getByRole('button', { name: 'Max' }))
  await refresh('2')
  expect(await screen.findByText('Wallet balance · 2 SPCX')).toBeTruthy()
  expect(screen.getByLabelText('Amount to sell')).toHaveProperty('value', '')
  expect(nativeQuote).not.toHaveBeenCalled()
})
