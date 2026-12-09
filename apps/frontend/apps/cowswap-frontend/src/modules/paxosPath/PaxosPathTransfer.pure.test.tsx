import { fireEvent, render, screen } from '@testing-library/react'
import { type Hex } from 'viem'

import live from './fixtures/usdg-arbitrum-robinhood.json'
import { burnHash, claimHash, savedClaim, savedTransfer } from './paxosPath.test-utils'
import { type PaxosPathStatus } from './paxosPathStatus.service'
import { PaxosPathTransferDetails } from './PaxosPathTransfer.pure'

// The Circle module's public entry loads the whole trade widget. Only its hash field is reused here.
jest.mock('modules/trade', () => ({ parameterizeTradeRoute: jest.fn() }))
jest.mock('modules/cctp', () => ({
  BridgeHashRecovery: jest.requireActual('modules/cctp/CctpTransfer.pure').CctpHashRecovery,
}))

const actions = { onClaim: jest.fn(), onResume: jest.fn(), onResumeClaim: jest.fn(), onFinish: jest.fn() }
const card = (status: PaxosPathStatus, transfer = savedTransfer, owner = true, busy = false): JSX.Element => (
  <PaxosPathTransferDetails
    transfer={transfer}
    amount="3.98 USDG"
    status={status}
    busy={busy}
    owner={owner}
    canClaim
    {...actions}
  />
)
const button = (name: string): HTMLButtonElement => screen.getByRole('button', { name, hidden: true })

beforeEach(() => jest.clearAllMocks())

it('shows what to keep for support before the owner can close an unresolved day-old transfer', () => {
  const stale: PaxosPathStatus = {
    text: 'Waiting for the source transaction',
    sourceConfirmed: false,
    abandonable: 'stale',
  }
  const { rerender } = render(card(stale))
  expect(screen.getByRole('link', { name: 'Source transaction' }).getAttribute('href')).toContain(burnHash)
  expect(screen.getByRole('link', { name: 'Paxos Support' })).toBeTruthy()
  fireEvent.click(button('I saved the recovery details. Dismiss this transfer'))
  expect(actions.onFinish).toHaveBeenCalledTimes(1)
  rerender(card(stale, { ...savedTransfer, burnHash: undefined }, false))
  expect(screen.getByRole('link', { name: 'Source wallet activity' }).getAttribute('href')).toContain(
    savedTransfer.owner,
  )
  expect(screen.queryByRole('button', { name: /Dismiss/ })).toBeNull()
})

it('takes the hash of a claim sent elsewhere while a delivery waits to be final', () => {
  render(
    card({ text: 'Tokens delivered. Waiting for final confirmation.', sourceConfirmed: true, mintUnconfirmed: true }),
  )
  fireEvent.change(screen.getByLabelText('Destination transaction hash'), { target: { value: claimHash } })
  fireEvent.click(button('Resume transfer'))
  expect(actions.onResumeClaim).toHaveBeenCalledWith(claimHash)
})

it("recovers a lost source hash, and lets go of a transfer only at an outcome or on the user's own check", () => {
  const lost = { ...savedTransfer, burnHash: undefined }
  const waiting: PaxosPathStatus = {
    text: 'Check your wallet activity and paste the burn transaction hash to resume.',
    sourceConfirmed: false,
  }
  const { rerender } = render(card(waiting, lost))
  expect(screen.getByText(/Saved source nonce: 5\./)).toBeTruthy()
  expect(screen.queryByRole('link', { name: /transaction|Paxos status/ })).toBeNull()
  expect(document.querySelector('details')).toBeNull()
  expect(screen.queryByRole('button', { name: /Dismiss|Start another/ })).toBeNull()
  fireEvent.change(screen.getByLabelText('Source transaction hash'), { target: { value: burnHash } })
  fireEvent.click(button('Resume transfer'))
  expect(actions.onResume).toHaveBeenCalledWith(burnHash)

  // Nothing visible is left of the bridge, but only the user sees the wallet: the card says
  // what to check there before it lets go, and still takes a hash.
  const quiet: PaxosPathStatus = {
    text: 'Nonce 5 did not bridge anything, and the network shows nothing else from your wallet since.',
    sourceConfirmed: false,
    abandonable: true,
  }
  rerender(card(quiet))
  expect(screen.getByText(/reject any bridge request still waiting there/)).toBeTruthy()
  expect(screen.getByText(/paste its hash below instead of starting again/)).toBeTruthy()
  expect(screen.getByLabelText('Source transaction hash')).toBeTruthy()
  fireEvent.click(button('My wallet shows no bridge request. Dismiss this transfer'))
  expect(actions.onFinish).toHaveBeenCalledTimes(1)
  // While this tab waits on the wallet, the request open there is the burn being signed: no advice
  // to reject it, and no dismissal.
  rerender(card(quiet, savedTransfer, true, true))
  expect(screen.queryByText(/reject any bridge request/)).toBeNull()
  expect(screen.queryByRole('button', { name: /Dismiss/, hidden: true })).toBeNull()
  // Another wallet cannot see what the owner's wallet holds, so it cannot make that check.
  rerender(card(quiet, savedTransfer, false))
  expect(screen.queryByRole('button', { name: /Dismiss/ })).toBeNull()
  expect(screen.getByText('Connect the wallet that started this transfer to dismiss it.')).toBeTruthy()

  // A reverted burn is an outcome, and a transaction the wallet sent again can still be attached.
  const reverted: PaxosPathStatus = {
    text: 'The source transaction reverted. No tokens were bridged.',
    outcome: 'notBurned',
    sourceConfirmed: false,
  }
  rerender(card(reverted))
  expect(screen.getByLabelText('Source transaction hash')).toBeTruthy()
  expect(screen.queryByText(/reject any bridge request/)).toBeNull()
  fireEvent.click(button('Start another transfer'))
  expect(actions.onFinish).toHaveBeenCalledTimes(2)

  const stopped: PaxosPathStatus = {
    text: 'Paxos could not complete this transfer (SOURCE_BURN_NOT_VERIFIED).',
    outcome: 'stopped',
    sourceConfirmed: true,
    receipt: live.receipt as Hex,
  }
  rerender(card(stopped))
  expect(screen.getByText(`Paxos receipt: ${live.receipt}`)).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Paxos Support' }).getAttribute('href')).toBe('https://support.paxos.com')
  expect(screen.queryByRole('link', { name: 'Paxos status' })).toBeNull()
  expect(screen.queryByLabelText('Source transaction hash')).toBeNull()
  fireEvent.click(button('I saved the receipt. Dismiss this transfer'))
  expect(actions.onFinish).toHaveBeenCalledTimes(3)

  const delivered: PaxosPathStatus = {
    text: 'Tokens received. Bridge complete.',
    outcome: 'completed',
    sourceConfirmed: true,
    mintHash: live.mintHash as Hex,
    claim: savedClaim,
  }
  rerender(card(delivered))
  expect(screen.getByRole('link', { name: 'Destination transaction' }).getAttribute('href')).toContain(
    `/tx/${live.mintHash}`,
  )
  expect(screen.queryByRole('link', { name: 'Paxos Support' })).toBeNull()
  // Nothing is left to claim once the tokens are delivered.
  expect(document.querySelector('details')).toBeNull()
  fireEvent.click(button('Start another transfer'))
  expect(actions.onFinish).toHaveBeenCalledTimes(4)
})
