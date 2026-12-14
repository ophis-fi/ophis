import type { ReactElement } from 'react'

import { act, fireEvent, render, screen } from '@testing-library/react'

import { MeshBridge } from './MeshBridge.container'
jest.mock('modules/wallet', () => ({ Web3Status: () => <span>EVM wallet control</span> }))
jest.mock('../state/trade.atoms', () => ({ nativeSolanaBusyAtom: jest.requireActual('jotai').atom(false) }))
const mockStatus = jest.fn()
const mockReview = jest.fn(async (transfer) => ({ transfer, fee: 10n }))
const mockConfirm = jest.fn()
jest.mock('common/constants/featureFlags', () => ({ TENET_ENABLED: true }))
jest.mock('entities/solana', () => {
  const account = { address: 'Bmgmw1u58sjif5vHZvURGAw3rh2PFQ2LohZL1bHWDDUF' }
  return { solanaConnectionAtom: jest.requireActual('jotai').atom({ account }) }
})
jest.mock('@cowprotocol/common-utils', () => ({ isIframe: () => false, isInjectedWidget: () => false }))
jest.mock('@cowprotocol/wallet', () => ({ useWalletInfo: () => ({ account: '0x' + '11'.repeat(20) }) }))
jest.mock('@cowprotocol/wallet-provider', () => ({ useWalletChainId: () => 42161 }))
jest.mock('@cowprotocol/ui', () => ({ ButtonPrimary: 'button' }))
jest.mock('legacy/state/application/hooks', () => ({ useToggleWalletModal: () => jest.fn() }))
jest.mock('modules/cctp', () => ({ useBridgeWallet: jest.fn().mockReturnValue({}) }))
jest.mock('modules/tenet', () => ({
  readMesh: () => jest.requireMock('modules/tenet').saved,
  saveMesh: (_: unknown, next: unknown) => {
    jest.requireMock('modules/tenet').saved = next
    globalThis.dispatchEvent(new Event('test'))
  },
  meshStatus: (...args: unknown[]) => mockStatus(...args),
  saved: null,
  MESH_KEY: 'test',
  reviewMesh: (t: unknown) => mockReview(t),
  confirmMesh: () => mockConfirm(),
}))
jest.mock('./SolanaWalletAction.container', () => ({ SolanaWalletPicker: () => null }))

it('requires a separate confirmation, never rounds input and invalidates review on edit', async () => {
  const onReceive = jest.fn()
  const form = (amount: string): ReactElement => (
    <MeshBridge route={{ chain: 42161, fromSolana: false, amount, onReceive }} />
  )
  const { rerender } = render(<MeshBridge />)
  expect(screen.queryByText(/TENET/)).toBeNull()
  rerender(form('1.0000001'))
  const review = screen.getByText('Review route and fees')
  fireEvent.click(review)
  expect(mockReview).not.toHaveBeenCalled()
  rerender(form('1000'))
  fireEvent.click(review)
  await screen.findByText(/Receive 999.7 USDT on Solana/)
  fireEvent.click(screen.getByText('Refresh quote'))
  await screen.findByText(/Receive 999.7 USDT on Solana/)
  expect(mockConfirm).not.toHaveBeenCalled()
  expect(onReceive).toHaveBeenCalledWith(999700000n)
  rerender(form('1'))
  expect(screen.queryByText('Confirm USDT bridge')).toBeNull()
  fireEvent.click(screen.getByText('Review route and fees'))
  fireEvent.click(await screen.findByText('Confirm USDT bridge'))
  await screen.findByText('Review route and fees')
  expect(mockConfirm).toHaveBeenCalledTimes(1)
})

it('restores a pending send, retries verification, checks manual delivery and clears tracking', async () => {
  const store = jest.requireMock('modules/tenet')
  store.saved = { chain: 1, amount: '12', evm: 'sender', solana: 'recipient' }
  const verify = (value: string): void => {
    fireEvent.change(screen.getByRole('textbox'), { target: { value } })
    fireEvent.click(screen.getByText('Verify transaction'))
  }
  jest.useFakeTimers()
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: { request: (_k: string, _opts: unknown, run: (lock: object) => void) => run({}) },
  })
  try {
    mockStatus.mockRejectedValueOnce(Error()).mockResolvedValueOnce({ guid: 'guid' })
    mockStatus.mockResolvedValueOnce({ guid: 'guid', delivered: 'dest' })
    render(<MeshBridge />)
    fireEvent.click(screen.getByText('Stop tracking'))
    expect(store.saved).toBeTruthy()
    verify('source')
    await screen.findByRole('alert')
    expect(store.saved.hash).toBe('source')
    await act(() => jest.advanceTimersByTimeAsync(20000))
    expect(screen.getByText(/Source confirmed/)).toBeTruthy()
    verify('dest')
    fireEvent.click(await screen.findByText('Finish'))
    expect(mockStatus).toHaveBeenLastCalledWith(expect.objectContaining({ hash: 'source' }), 'dest')
    expect(store.saved).toBeNull()
  } finally {
    Reflect.deleteProperty(navigator, 'locks')
    jest.useRealTimers()
  }
})
