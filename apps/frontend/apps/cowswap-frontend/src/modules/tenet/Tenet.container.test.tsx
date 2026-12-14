import { type QuoteResults } from '@cowprotocol/cow-sdk'
import { CurrencyAmount, Token } from '@cowprotocol/currency'

import { fireEvent, render, screen } from '@testing-library/react'
import { TENET_NETWORKS } from 'entities/tenet'

import { useUsdAmount } from 'modules/usdAmount'

import { TenetDetails, TenetRecovery } from './Tenet.container'
import { type TenetRoute } from './useTenetRoute'

jest.mock('@cowprotocol/wallet-provider', () => ({ useWalletChainId: () => 1 }))
jest.mock('legacy/state/application/hooks', () => ({ useToggleWalletModal: () => jest.fn() }))
jest.mock('modules/usdAmount', () => ({ useUsdAmount: jest.fn().mockReturnValue({ value: null }) }))
jest.mock('@cowprotocol/common-hooks', () => ({
  ...jest.requireActual('@cowprotocol/common-hooks'),
  useMediaQuery: () => false,
}))
jest.mock('@cowprotocol/tokens', () => ({ TokenLogo: () => null }))
jest.mock('modules/trade', () => ({ parameterizeTradeRoute: jest.fn() }))
jest.mock('modules/cctp', () => ({
  BridgeCard: 'section',
  BridgeHashRecovery: jest.requireActual('../cctp/CctpTransfer.pure').CctpHashRecovery,
}))

const account = '0x1111111111111111111111111111111111111111'
const pair = { source: 1, destination: 43114, asset: 'USAT' as const, swap: false }
function route(): TenetRoute {
  return {
    account,
    active: true,
    pair,
    blocked: null,
    source: 1,
    saved: null,
    storageError: false,
    busy: '',
    error: '',
    drop: '',
    ready: true,
    canResume: false,
    params: {},
    output: null,
    tracking: { setManual: jest.fn(), setDestination: jest.fn() },
    load: jest.fn(),
    sign: jest.fn(),
    decline: jest.fn(),
    switchChain: jest.fn(),
    finish: jest.fn(),
    setDrop: jest.fn(),
  }
}

it('allows destination gas and provider fallback without signing', () => {
  const state = route()
  render(<TenetDetails route={state} />)
  fireEvent.change(screen.getByLabelText(/Destination gas in AVAX/), { target: { value: '0.03' } })
  expect(state.setDrop).toHaveBeenCalledWith('0.03')
  fireEvent.click(screen.getByText('Review route and fees'))
  expect(state.load).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByText('Use another route'))
  expect(state.decline).toHaveBeenCalled()
  expect(state.sign).not.toHaveBeenCalled()
})

it('keeps blocked EVM route warnings visible', () => {
  render(<TenetRecovery route={{ ...route(), active: false, blocked: 'Choose a personal wallet' }} />)
  expect(screen.getByRole('status').textContent).toBe('Choose a personal wallet')
})

it('automatically requests a fresh quote once after settlement and requires separate consent', () => {
  const state = route()
  state.active = false
  state.saved = {
    ...pair,
    owner: account,
    amount: '1',
    drop: '0',
    swap: { uid: '0x' + '31'.repeat(56), sell: account, sellAmount: '2', minimum: '1' },
  }
  state.tracking.status = { text: 'Swap settled', amount: 3n }
  const { rerender } = render(<TenetRecovery route={state} />)
  expect(state.load).not.toHaveBeenCalled()
  state.canResume = true
  rerender(<TenetRecovery route={state} />)
  rerender(<TenetRecovery route={{ ...state }} />)
  expect(state.load).toHaveBeenCalledTimes(1)
  expect(state.sign).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText(/Keep tokens here/))
  expect(state.finish).toHaveBeenCalled()
})

it.each([true, false])('keeps damaged storage visible without showing a send button, active %s', (active) => {
  const state = { ...route(), storageError: true, active }
  render(active ? <TenetDetails route={state} /> : <TenetRecovery route={state} />)
  expect(screen.getByRole('alert')).toBeTruthy()
  expect(screen.queryByText('Review route and fees')).toBeNull()
})

it('lets the user replace a manual destination hash or resume automatic tracking', () => {
  const state = route()
  state.saved = {
    source: 1,
    destination: 43114,
    asset: 'USAT',
    owner: account,
    amount: '15',
    drop: '0',
    transfer: { fee: '7', nonce: 1 },
  }
  state.tracking.status = { text: 'Waiting for receipt', guid: '0x42' }
  state.tracking.manualDestination = true
  render(<TenetDetails route={state} />)
  fireEvent.change(screen.getByLabelText('Destination transaction hash'), { target: { value: '0x' + '31'.repeat(32) } })
  fireEvent.click(screen.getByText('Resume transfer'))
  expect(state.tracking.setDestination).toHaveBeenCalledWith('0x' + '31'.repeat(32))
  fireEvent.click(screen.getByText(/Clear destination hash/))
  expect(state.tracking.setDestination).toHaveBeenLastCalledWith('')
  expect(state.tracking.setManual).not.toHaveBeenCalled()
})

it.each([true, false])('shows exact reviewed units and only available token prices before signing, swap %s', (swap) => {
  const state = route()
  const usd = new Token(1, account, 6, 'USD')
  const priced = jest.mocked(useUsdAmount)
  priced.mockImplementation((amount) => ({
    value: amount?.currency.chainId === 43114 ? CurrencyAmount.fromRawAmount(usd, '1230000') : null,
    isLoading: false,
  }))
  state.pair = { ...pair, swap }
  state.quote = {
    swap: swap ? { amount: 1500000n, sell: TENET_NETWORKS[2].USDT0.token, result: {} as QuoteResults } : undefined,
    job: { source: 1, destination: 43114, asset: 'USAT', owner: account, amount: '1234567', drop: '0' },
    fee: 1n,
    base: 1n,
    gas: 1n,
    time: Date.now(),
  }
  const { container } = render(<TenetDetails route={state} />)
  expect(container.textContent?.includes('Exact amount 1.5 USDT')).toBe(swap)
  expect(container.textContent).toContain('Exact amount 1.234567 USAT')
  expect(container.querySelector('.fiat-amount')?.textContent).toContain('$1.23')
  expect(container.textContent).toContain('USD unavailable')
  expect(state.sign).not.toHaveBeenCalled()
  priced.mockReturnValue({ value: null, isLoading: false })
})
