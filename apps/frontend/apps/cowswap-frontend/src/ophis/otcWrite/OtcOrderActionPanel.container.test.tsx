import { USDT } from '@cowprotocol/common-const'

import { i18n } from '@lingui/core'
import { I18nProvider } from '@lingui/react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { readOtcOrder } from 'ophis/otc'
import { maxUint256 } from 'viem'

import { OtcOrderActionPanel } from './OtcOrderActionPanel.container'
import { OtcOrderTermsSummary } from './OtcOrderTermsSummary.pure'
import { reviewedOtcToken } from './otcWriteForm'
import { mockOtcManifest, mockOtcOrder, mockOtcWriteClient, NOW, TX_HASH } from './prepareOtcTransactionTest.utils'
import { useOtcNetworkReads } from './useOtcNetworkReads'

jest.mock('@cowprotocol/wallet', () => ({
  useWalletInfo: () => ({ account: '0x1111111111111111111111111111111111111111', chainId: 1 }),
}))
jest.mock('wagmi', () => ({ useWalletClient: () => ({}) }))
jest.mock('ophis/otc', () => ({ ...jest.requireActual('ophis/otc'), readOtcOrder: jest.fn() }))
jest.mock('./useOtcNetworkReads', () => ({ useOtcNetworkReads: jest.fn() }))
jest.mock('./OtcActionControl.container', () => {
  const { useState } = jest.requireActual<typeof import('react')>('react')
  return {
    OtcActionControl: ({ definition }: { definition: { reviewed: boolean } }) => {
      const [pending, setPending] = useState(false)
      return (
        <button disabled={pending || !definition.reviewed} onClick={() => setPending(true)}>
          {pending ? 'Waiting for receipt' : 'Submit reviewed order'}
        </button>
      )
    },
  }
})
jest.mock('./useOtcUsdAmount', () => ({ useOtcUsdAmount: () => ({ value: null, isLoading: false }) }))

const read = jest.mocked(readOtcOrder)

beforeEach(() => {
  jest.useFakeTimers()
  read.mockReset().mockRejectedValue(new Error('Ophis OTC order read timed out'))
  jest.mocked(useOtcNetworkReads).mockReturnValue({
    transportId: 1,
    networkResponse: { data: `0x${'aa'.repeat(32)}`, error: null, mutate: jest.fn() },
    writeClient: mockOtcWriteClient(),
    wallet: null,
    allowanceResponse: { data: null, error: null, mutate: jest.fn() },
  })
})

afterEach(() => {
  cleanup()
  jest.useRealTimers()
})

it('shows a failed order read immediately and waits for an explicit retry', async () => {
  render(
    <I18nProvider i18n={i18n}>
      <OtcOrderActionPanel orderId={7n} />
    </I18nProvider>,
  )
  const retry = await screen.findByRole('button', { name: 'Retry order' })
  await act(async () => jest.advanceTimersByTime(20_000))
  expect(read).toHaveBeenCalledTimes(1)
  await act(async () => fireEvent.click(retry))
  expect(read).toHaveBeenCalledTimes(2)
})

it.each([
  { maker: '0x1111111111111111111111111111111111111111', label: 'Cancel order', canReview: true },
  { maker: '0x2222222222222222222222222222222222222222', label: 'Fill order', canReview: false },
] as const)('handles an unlimited external order when showing $label', async ({ maker, label, canReview }) => {
  read.mockResolvedValue({
    order: mockOtcOrder({ orderId: 11n, maker, amountB: maxUint256 }),
    timestamp: 1_755_792_000n,
    blockNumber: 200n,
    blockHash: TX_HASH,
  })
  render(
    <I18nProvider i18n={i18n}>
      <OtcOrderActionPanel orderId={11n} />
    </I18nProvider>,
  )
  await screen.findByText(label)
  expect(screen.queryByRole('checkbox') !== null).toBe(canReview)
})

it('replaces previously verified terms with recovery when a refresh fails', async () => {
  read.mockResolvedValueOnce({
    order: mockOtcOrder({
      orderId: 8n,
      maker: '0x1111111111111111111111111111111111111111',
      tokenA: USDT.address,
      amountA: 1_000_001n,
    }),
    timestamp: 1_755_792_000n,
    blockNumber: 200n,
    blockHash: TX_HASH,
  })
  render(
    <I18nProvider i18n={i18n}>
      <OtcOrderActionPanel orderId={8n} />
    </I18nProvider>,
  )
  await screen.findByText('Cancel order')
  expect(screen.getByText('Recorded deposit of 1.000001 USDT.')).toBeTruthy()
  expect(screen.getByText(/USDT transfer fees can change/)).toBeTruthy()
  fireEvent.click(screen.getByRole('checkbox'))
  expect(screen.getByRole('button', { name: 'Submit reviewed order' }).hasAttribute('disabled')).toBe(false)
  await act(async () => jest.advanceTimersByTime(5_000))
  await screen.findByRole('button', { name: 'Retry order' })
  expect(screen.queryByText(/Recorded deposit of/)).toBeNull()
  expect(screen.getByRole('button', { name: 'Submit reviewed order' }).hasAttribute('disabled')).toBe(true)
  await act(async () => jest.advanceTimersByTime(20_000))
  expect(read).toHaveBeenCalledTimes(2)
})

it('keeps an active action control mounted when a background order read fails', async () => {
  read.mockResolvedValueOnce({
    order: mockOtcOrder({ orderId: 9n, maker: '0x1111111111111111111111111111111111111111' }),
    timestamp: 1_755_792_000n,
    blockNumber: 200n,
    blockHash: TX_HASH,
  })
  render(
    <I18nProvider i18n={i18n}>
      <OtcOrderActionPanel orderId={9n} />
    </I18nProvider>,
  )
  fireEvent.click(await screen.findByRole('checkbox'))
  fireEvent.click(screen.getByRole('button', { name: 'Submit reviewed order' }))
  await act(async () => jest.advanceTimersByTime(5_000))
  await screen.findByRole('button', { name: /Retry (?:fork )?order/ })
  expect(screen.getByRole('button', { name: 'Waiting for receipt' }).hasAttribute('disabled')).toBe(true)
  expect(screen.queryByText(/Recorded deposit of/)).toBeNull()
})

it('withholds the taker review while the order is absent from finalized state, then requires review of new terms', async () => {
  const initial = mockOtcOrder({ orderId: 12n })
  let current = initial
  let finalized = false
  read.mockImplementation(async (_client, _id, _manifest, atBlock) => ({
    blockNumber: atBlock?.number ?? 200n,
    blockHash: TX_HASH,
    timestamp: NOW,
    order: atBlock && !finalized ? null : current,
  }))
  render(
    <I18nProvider i18n={i18n}>
      <OtcOrderActionPanel orderId={12n} />
    </I18nProvider>,
  )
  await screen.findByText('Waiting for Ethereum to finalize the reviewed order.')
  expect(screen.queryByRole('checkbox')).toBeNull()
  finalized = true
  await act(async () => jest.advanceTimersByTime(5_000))
  fireEvent.click(await screen.findByRole('checkbox'))
  expect(screen.getByRole('button', { name: 'Submit reviewed order' }).hasAttribute('disabled')).toBe(false)
  current = { ...initial, amountB: initial.amountB + 1n }
  await act(async () => jest.advanceTimersByTime(5_000))
  await screen.findByText('Pay 8000.000001 USDC.')
  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false)
  expect(screen.getByRole('button', { name: 'Submit reviewed order' }).hasAttribute('disabled')).toBe(true)
})

it('shows the fee escrow payment and maker proceeds from the same raw amounts used for the fill', () => {
  const order = mockOtcOrder()
  const manifest = mockOtcManifest()
  render(
    <I18nProvider i18n={i18n}>
      <OtcOrderTermsSummary
        order={order}
        isMaker={false}
        manifest={{
          ...manifest,
          version: 'ophis-fees-v2',
          contract: { ...manifest.contract, address: '0x1111111111111111111111111111111111111111' },
        }}
        paymentToken={reviewedOtcToken(order.tokenB)}
        receivedToken={reviewedOtcToken(order.tokenA)}
        paymentUsdValue={null}
        receivedUsdValue={null}
        paymentUsdLoading={false}
        receivedUsdLoading={false}
      />
    </I18nProvider>,
  )
  expect(screen.getByText('Pay 8008 USDC.')).toBeTruthy()
  expect(
    screen.getByText('Gross price 8000 USDC. Taker fee 8 USDC. Maker fee 4 USDC. Maker receives 7996 USDC.'),
  ).toBeTruthy()
})
