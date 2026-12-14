import { fireEvent, render, screen } from '@testing-library/react'

import { MeshBridge } from './MeshBridge.container'

jest.mock('modules/wallet', () => ({ Web3Status: () => <span>EVM wallet control</span> }))

const mockWallet = {}
const mockSol = { account: { address: 'Bmgmw1u58sjif5vHZvURGAw3rh2PFQ2LohZL1bHWDDUF' } }
const mockReview = jest.fn(async (transfer) => ({ transfer, fee: 10n }))
const mockConfirm = jest.fn()
jest.mock('common/constants/featureFlags', () => ({ TENET_ENABLED: true }))
jest.mock('entities/solana', () => ({ solanaConnectionAtom: 'connection' }))
jest.mock('jotai', () => ({ useAtomValue: () => mockSol }))
jest.mock('@cowprotocol/common-utils', () => ({ isIframe: () => false, isInjectedWidget: () => false }))
jest.mock('@cowprotocol/wallet', () => ({
  useWalletInfo: () => ({ account: '0x1111111111111111111111111111111111111111' }),
}))
jest.mock('@cowprotocol/wallet-provider', () => ({ useWalletChainId: () => 42161 }))
jest.mock('@cowprotocol/ui', () => ({ ButtonPrimary: 'button' }))
jest.mock('legacy/state/application/hooks', () => ({ useToggleWalletModal: () => jest.fn() }))
jest.mock('modules/cctp', () => ({ useBridgeWallet: () => mockWallet }))
jest.mock('modules/tenet', () => ({
  readMesh: () => null,
  MESH_KEY: 'test',
  reviewMesh: (t: unknown) => mockReview(t),
  confirmMesh: () => mockConfirm(),
}))
jest.mock('./SolanaWalletAction.container', () => ({ SolanaWalletPicker: () => null }))

it('requires a separate confirmation, never rounds input and invalidates review on edit', async () => {
  render(<MeshBridge />)
  fireEvent.click(screen.getByText('Bridge USDT with TENET'))
  expect(screen.getByText('EVM wallet control')).toBeTruthy()
  fireEvent.change(screen.getByLabelText('Direction'), { target: { value: 'to' } })
  const amount = screen.getByLabelText(/Amount in USDT0/)
  const review = screen.getByText('Review route and fees')
  fireEvent.change(amount, { target: { value: '1.0000001' } })
  fireEvent.click(review)
  expect(mockReview).not.toHaveBeenCalled()
  fireEvent.change(amount, { target: { value: '1000' } })
  fireEvent.click(review)
  await screen.findByText(/Receive 999.7 USDT on Solana/)
  expect(mockConfirm).not.toHaveBeenCalled()
  fireEvent.change(amount, { target: { value: '1' } })
  expect(screen.queryByText('Confirm USDT bridge')).toBeNull()
  fireEvent.click(screen.getByText('Review route and fees'))
  fireEvent.click(await screen.findByText('Confirm USDT bridge'))
  await screen.findByText('Review route and fees')
  expect(mockConfirm).toHaveBeenCalledTimes(1)
})
