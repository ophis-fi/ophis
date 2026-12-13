import { fireEvent, render, screen } from '@testing-library/react'

import { TenetDetails, TenetRecovery } from './Tenet.container'
import { type TenetRoute } from './useTenetRoute'

jest.mock('@cowprotocol/wallet-provider', () => ({ useWalletChainId: () => 1 }))
jest.mock('legacy/state/application/hooks', () => ({ useToggleWalletModal: () => jest.fn() }))
jest.mock('modules/usdAmount', () => ({ useUsdAmount: () => ({ value: null }) }))
jest.mock('modules/cctp', () => ({ BridgeCard: 'section', BridgeHashRecovery: 'div' }))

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

it('keeps damaged storage visible without showing a send button', () => {
  render(<TenetDetails route={{ ...route(), storageError: true }} />)
  expect(screen.getByRole('alert')).toBeTruthy()
  expect(screen.queryByText('Review route and fees')).toBeNull()
})
