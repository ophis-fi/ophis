import { useWalletInfo } from '@cowprotocol/wallet'
import { useWalletChainId } from '@cowprotocol/wallet-provider'

import { fireEvent, render, screen } from '@testing-library/react'
import { type Hex } from 'viem'

import live from './fixtures/usdg-arbitrum-robinhood.json'
import { PaxosPathSwapDetails, PaxosPathSwapRecovery } from './PaxosPath.container'
import { type PaxosPathQuote } from './paxosPath.service'
import { burnHash, claimHash, owner, savedTransfer } from './paxosPath.test-utils'
import { type PaxosPathStatus } from './paxosPathStatus.service'
import { type PaxosPathSwapRoute } from './usePaxosPathSwapRoute'
import { type PaxosPathFlow } from './usePaxosPathTransfer'

const mockConnect = jest.fn()
jest.mock('legacy/state/application/hooks', () => ({ useToggleWalletModal: () => mockConnect }))
jest.mock('@cowprotocol/wallet', () => ({ useWalletInfo: jest.fn() }))
jest.mock('@cowprotocol/wallet-provider', () => ({ useWalletChainId: jest.fn() }))
// The Circle module's public entry loads the whole trade widget. Only its card and hash field are reused here.
jest.mock('modules/trade', () => ({ parameterizeTradeRoute: jest.fn() }))
jest.mock('modules/cctp', () => ({
  BridgeCard: jest.requireActual('modules/cctp/Cctp.styled').Card,
  BridgeHashRecovery: jest.requireActual('modules/cctp/CctpTransfer.pure').CctpHashRecovery,
}))

const ARBITRUM = 42161
const ROBINHOOD = 4663
const flow: PaxosPathFlow = {
  quote: null,
  transfer: null,
  status: null,
  error: null,
  recoveryError: null,
  busy: '',
  loadQuote: jest.fn(),
  clearQuote: jest.fn(),
  assertCurrentQuote: jest.fn(),
  switchNetwork: jest.fn(),
  bridge: jest.fn(),
  claim: jest.fn(),
  resume: jest.fn(),
  resumeClaim: jest.fn(),
  finish: jest.fn(),
}
const routeWith = (
  changes: Partial<PaxosPathFlow> = {},
  route: Partial<PaxosPathSwapRoute> = {},
): PaxosPathSwapRoute => ({
  params: {},
  active: true,
  asset: 'USDG',
  blocked: null,
  output: null,
  flow: { ...flow, ...changes },
  ...route,
})
const quote: PaxosPathQuote = {
  asset: 'USDG',
  source: ARBITRUM,
  destination: ROBINHOOD,
  owner,
  amount: live.amount,
  fee: '20000',
  quotedAt: 1,
}
const signed: PaxosPathStatus = {
  text: 'Paxos signed the transfer and is delivering your tokens.',
  sourceConfirmed: true,
  receipt: live.receipt as Hex,
  claim: {
    payload: live.witnessPayload as Hex,
    witnessSignature: live.witnessSignature as Hex,
    attestorSignature: `0x${'11'.repeat(64)}1b`,
    mintAmount: 3_980_000n,
    expiresAt: 1_800_003_600,
    nonce: live.nonce as Hex,
  },
}
const connect = (account: string | undefined, chainId?: number): void => {
  jest.mocked(useWalletInfo).mockReturnValue({ account } as ReturnType<typeof useWalletInfo>)
  jest.mocked(useWalletChainId).mockReturnValue(chainId)
}
const button = (name: string): HTMLButtonElement => screen.getByRole('button', { name, hidden: true })
const pending = (status: PaxosPathStatus, transfer = savedTransfer): PaxosPathSwapRoute =>
  routeWith({ transfer, status }, { active: false, asset: undefined })

beforeEach(() => {
  jest.clearAllMocks()
  connect(owner, ARBITRUM)
})

it('asks for the Paxos fee first, then bridges only from the source network', () => {
  const details = (route: PaxosPathSwapRoute, amount?: bigint): JSX.Element => (
    <PaxosPathSwapDetails route={route} source={ARBITRUM} destination={ROBINHOOD} amount={amount} />
  )
  connect(undefined)
  const { rerender } = render(details(routeWith(), 3_980_000n))
  fireEvent.click(button('Connect wallet'))
  expect(mockConnect).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole('button', { name: 'Review delivery fee' })).toBeNull()

  connect(owner, ARBITRUM)
  rerender(details(routeWith()))
  expect(button('Review delivery fee').disabled).toBe(true)
  rerender(details(routeWith(), 3_980_000n))
  fireEvent.click(button('Review delivery fee'))
  expect(flow.loadQuote).toHaveBeenCalledWith(ARBITRUM, ROBINHOOD, 3_980_000n, 'USDG')
  expect(screen.queryByRole('button', { name: 'Bridge USDG' })).toBeNull()

  // The wallet itself is on another network, whatever network the app shows.
  connect(owner, 1)
  rerender(details(routeWith({ quote }), 3_980_000n))
  expect(screen.getByText('0.02 USDG')).toBeTruthy()
  expect(screen.getByText('3.96 USDG')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Bridge USDG' })).toBeNull()
  fireEvent.click(button('Switch to Arbitrum One'))
  expect(flow.switchNetwork).toHaveBeenCalledWith(ARBITRUM)
  expect(flow.bridge).not.toHaveBeenCalled()

  connect(owner, ARBITRUM)
  rerender(details(routeWith({ quote }), 3_980_000n))
  fireEvent.click(button('Bridge USDG'))
  expect(flow.bridge).toHaveBeenCalledTimes(1)
  expect(button('Refresh delivery fee').disabled).toBe(false)

  rerender(
    details(
      routeWith({ quote, busy: 'Confirm the bridge in your wallet', error: 'Insufficient token balance' }),
      3_980_000n,
    ),
  )
  expect(button('Bridge USDG').disabled).toBe(true)
  expect(button('Refresh delivery fee').disabled).toBe(true)
  expect(screen.getByRole('status').textContent).toBe('Confirm the bridge in your wallet')
  expect(screen.getByRole('alert').textContent).toBe('Insufficient token balance')
})

it('tracks a transfer beside any pair and keeps the manual claim behind Paxos delivery', () => {
  const { rerender } = render(<PaxosPathSwapRecovery route={pending(signed)} />)
  expect(screen.getByText('3.98 USDG · Arbitrum One → Robinhood Chain')).toBeTruthy()
  expect(screen.getByText(signed.text)).toBeTruthy()
  expect(screen.getByText(`Paxos receipt: ${live.receipt}`)).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Source transaction' }).getAttribute('href')).toBe(
    `https://arbiscan.io/tx/${burnHash}`,
  )
  expect(screen.getByRole('link', { name: 'Paxos status' }).getAttribute('href')).toBe('https://status.paxos.com')
  expect(screen.queryByLabelText('Source transaction hash')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Start another transfer' })).toBeNull()

  // Paxos is delivering: the claim stays folded away, and it needs the wallet on the destination network.
  expect(document.querySelector('details')?.open).toBe(false)
  fireEvent.click(button('Switch to Robinhood Chain'))
  expect(flow.switchNetwork).toHaveBeenCalledWith(ROBINHOOD)
  expect(flow.claim).not.toHaveBeenCalled()

  connect(owner, ROBINHOOD)
  rerender(<PaxosPathSwapRecovery route={pending({ ...signed, claimUrgent: true })} />)
  expect(document.querySelector('details')?.open).toBe(true)
  expect(document.querySelector('details')?.textContent).toContain('Claim now on Robinhood Chain')
  fireEvent.click(button('Claim on Robinhood Chain'))
  expect(flow.claim).toHaveBeenCalledTimes(1)

  // Only the wallet that receives the tokens is offered the claim.
  connect('0x0000000000000000000000000000000000000002', ROBINHOOD)
  rerender(<PaxosPathSwapRecovery route={pending(signed)} />)
  expect(button('Claim on Robinhood Chain').disabled).toBe(true)
  expect(screen.getByText('Connect the recipient wallet on Robinhood Chain to claim.')).toBeTruthy()
  connect(undefined)
  rerender(<PaxosPathSwapRecovery route={pending(signed)} />)
  fireEvent.click(button('Connect wallet'))
  expect(mockConnect).toHaveBeenCalledTimes(1)

  // A claim in flight cannot be sent twice, and its lost hash can be recovered.
  connect(owner, ROBINHOOD)
  const claiming = { ...signed, claimPending: true }
  rerender(<PaxosPathSwapRecovery route={pending(claiming, { ...savedTransfer, claimNonce: 3 })} />)
  expect(document.querySelector('details')?.open).toBe(true)
  expect(button('Claim on Robinhood Chain').disabled).toBe(true)
  expect(document.querySelector('details')?.textContent).toContain('Saved claim nonce: 3')
  fireEvent.change(screen.getByLabelText('Destination transaction hash'), { target: { value: ` ${claimHash} ` } })
  fireEvent.click(button('Resume transfer'))
  expect(flow.resumeClaim).toHaveBeenCalledWith(claimHash)
  expect(flow.claim).toHaveBeenCalledTimes(1)
  // Near expiry nothing blocks the claim: a mint is safe to retry, and Paxos does not reissue its authorization.
  rerender(
    <PaxosPathSwapRecovery route={pending({ ...claiming, claimUrgent: true }, { ...savedTransfer, claimNonce: 3 })} />,
  )
  expect(button('Claim on Robinhood Chain').disabled).toBe(false)
})

it('recovers a lost source hash and releases the transfer only at a final outcome', () => {
  const lost = { ...savedTransfer, burnHash: undefined }
  const waiting: PaxosPathStatus = {
    text: 'Check your wallet activity and paste the burn transaction hash to resume.',
    sourceConfirmed: false,
  }
  const { rerender } = render(<PaxosPathSwapRecovery route={pending(waiting, lost)} />)
  expect(screen.getByText(/Saved source nonce: 5\./)).toBeTruthy()
  expect(screen.queryByRole('link', { name: /transaction/ })).toBeNull()
  expect(document.querySelector('details')).toBeNull()
  expect(screen.queryByRole('button', { name: /Dismiss|Start another/ })).toBeNull()
  fireEvent.change(screen.getByLabelText('Source transaction hash'), { target: { value: burnHash } })
  fireEvent.click(button('Resume transfer'))
  expect(flow.resume).toHaveBeenCalledWith(burnHash)

  const stopped: PaxosPathStatus = {
    text: 'Paxos could not complete this transfer (SOURCE_BURN_NOT_VERIFIED).',
    outcome: 'stopped',
    sourceConfirmed: true,
    receipt: live.receipt as Hex,
  }
  rerender(<PaxosPathSwapRecovery route={pending(stopped)} />)
  expect(screen.getByText(`Paxos receipt: ${live.receipt}`)).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Paxos Support' }).getAttribute('href')).toBe('https://support.paxos.com')
  expect(screen.queryByRole('link', { name: 'Paxos status' })).toBeNull()
  expect(screen.queryByLabelText('Source transaction hash')).toBeNull()
  fireEvent.click(button('I saved the receipt. Dismiss this transfer'))
  expect(flow.finish).toHaveBeenCalledTimes(1)

  const delivered: PaxosPathStatus = {
    text: 'Tokens received. Bridge complete.',
    outcome: 'completed',
    sourceConfirmed: true,
    mintHash: live.mintHash as Hex,
    claim: signed.claim,
  }
  rerender(<PaxosPathSwapRecovery route={pending(delivered)} />)
  expect(screen.getByRole('link', { name: 'Destination transaction' }).getAttribute('href')).toContain(
    `/tx/${live.mintHash}`,
  )
  expect(screen.queryByRole('link', { name: 'Paxos Support' })).toBeNull()
  // Nothing is left to claim once the tokens are delivered.
  expect(document.querySelector('details')).toBeNull()
  fireEvent.click(button('Start another transfer'))
  expect(flow.finish).toHaveBeenCalledTimes(2)
})

it('stays out of the way of other pairs, and never hides unreadable saved data', () => {
  const { container, rerender } = render(<PaxosPathSwapRecovery route={routeWith({ transfer: savedTransfer })} />)
  expect(container.innerHTML).toBe('')
  rerender(<PaxosPathSwapRecovery route={routeWith({}, { active: false, asset: undefined })} />)
  expect(container.innerHTML).toBe('')

  const blocked = 'This bridge delivers to your connected wallet. Clear the custom recipient to continue.'
  rerender(<PaxosPathSwapRecovery route={routeWith({}, { active: false, blocked })} />)
  expect(screen.getByRole('status').textContent).toBe(blocked)
  expect(screen.queryByRole('button')).toBeNull()

  const recoveryError = 'Saved bridge data is invalid. Keep your source transaction hash for recovery.'
  const unreadable = routeWith({ recoveryError, error: recoveryError }, { active: false, asset: undefined })
  rerender(<PaxosPathSwapRecovery route={unreadable} />)
  expect(screen.getByRole('alert').textContent).toBe(recoveryError)
  rerender(<PaxosPathSwapDetails route={{ ...unreadable, active: true }} source={1} destination={2} amount={1n} />)
  expect(screen.getByRole('alert').textContent).toBe(recoveryError)
  expect(screen.queryByRole('button')).toBeNull()
})
