import { useAtomValue } from 'jotai'
import { useState, useLayoutEffect, useRef, useEffect, type ReactNode } from 'react'

import { isIframe, isInjectedWidget } from '@cowprotocol/common-utils'
import { ButtonPrimary } from '@cowprotocol/ui'
import { useWalletInfo } from '@cowprotocol/wallet'
import { useWalletChainId } from '@cowprotocol/wallet-provider'

import { meshTerms, supportsOphisProtectedSwap, type MeshChain } from '@ophis/solana-sdk'
import { solanaConnectionAtom } from 'entities/solana'
import { formatUnits, getAddress, parseUnits, type Hex } from 'viem'

import { useToggleWalletModal } from 'legacy/state/application/hooks'

import { useBridgeWallet } from 'modules/cctp'
import { reviewMesh, confirmMesh, type MeshQuote, MESH_KEY, readMesh } from 'modules/tenet'
import { Web3Status } from 'modules/wallet'

import { TENET_ENABLED } from 'common/constants/featureFlags'

import { MeshRecovery } from './MeshRecovery.container'
import { SolanaWalletPicker } from './SolanaWalletAction.container'

import * as styledEl from '../pure/NativeSolana.styled'

function Terms({ quote }: { quote: MeshQuote }): ReactNode {
  const { transfer: t, fee, approval, gas } = quote
  const { pool, received } = meshTerms(t)
  const asset = t.chain === 1 ? 'USDT' : 'USDT0'
  return (
    <>
      <p>
        Send {formatUnits(t.amount, 6)} {t.fromSolana ? 'USDT' : asset} from{' '}
        {t.fromSolana ? 'Solana' : t.chain === 1 ? 'Ethereum' : 'Arbitrum'}
      </p>
      <code>{t.fromSolana ? t.solana : t.evm}</code>
      <p>
        Receive {formatUnits(received, 6)} {t.fromSolana ? asset : 'USDT'} on{' '}
        {t.fromSolana ? (t.chain === 1 ? 'Ethereum' : 'Arbitrum') : 'Solana'}
      </p>
      <code>{t.fromSolana ? t.evm : t.solana}</code>
      <p>
        Transfer fee {formatUnits(t.amount - received, 6)} USDT included. Delivery costs{' '}
        {t.fromSolana ? formatUnits(fee, 9) + ' SOL' : formatUnits(fee, 18) + ' ETH'} extra.
      </p>
      <p>
        {gas === undefined
          ? 'Your wallet shows the Solana network fee.'
          : 'Estimated gas for the next step is ' + formatUnits(gas, 18) + ' ETH.'}
      </p>
      {approval !== undefined && (
        <p>
          Allowance for <code>{pool}</code> will be set to {formatUnits(approval, 6)} {asset}. Review the transfer
          separately after approval.
        </p>
      )}
    </>
  )
}

function actionLabel(busy: boolean, switching: boolean, chain: MeshChain, quote?: MeshQuote): string {
  if (busy) return 'Check your wallet and wait…'
  if (switching) return 'Switch to ' + (chain === 1 ? 'Ethereum' : 'Arbitrum')
  if (!quote) return 'Review route and fees'
  if (quote.approval === undefined) return 'Confirm USDT bridge'
  return quote.approval === 0n ? 'Reset allowance' : 'Approve exact amount'
}
function Amount({
  amount,
  setAmount,
  busy,
  asset,
}: {
  amount: string
  setAmount: (value: string) => void
  busy: boolean
  asset: string
}): ReactNode {
  return (
    <styledEl.Field>
      Amount in {asset}
      <input
        disabled={busy}
        inputMode="decimal"
        value={amount}
        placeholder="0.00"
        onChange={(e) => setAmount(e.target.value)}
      />
    </styledEl.Field>
  )
}

function MeshForm(): ReactNode {
  const connection = useAtomValue(solanaConnectionAtom)
  const { account } = useWalletInfo()
  const actual = useWalletChainId()
  const connect = useToggleWalletModal()
  const wallet = useBridgeWallet()
  const [chain, setChain] = useState<MeshChain>(42161)
  const [fromSolana, setFrom] = useState(true)
  const [amount, setAmount] = useState('')
  const [quote, setQuote] = useState<MeshQuote>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const version = useRef<symbol | null>(null)
  const pending = useRef(false)
  useLayoutEffect(() => {
    version.current = Symbol()
    setQuote(undefined)
    setError('')
    return () => {
      version.current = null
    }
  }, [chain, fromSolana, amount, actual, account, connection, wallet])
  const run = async (sign: boolean): Promise<void> => {
    if (!account || !connection || !wallet || pending.current) return
    const id = version.current
    const current = (): void => {
      if (id !== version.current) throw Error('Wallet or transfer changed. Review again.')
    }
    pending.current = true
    setBusy(true)
    setError('')
    setQuote(undefined)
    try {
      if (actual !== chain) return await wallet.switchChain({ id: chain }).then(() => undefined)
      if (fromSolana && !supportsOphisProtectedSwap(connection.wallet, connection.account))
        throw Error('Select a Solana wallet that supports signing versioned transactions.')
      if (sign && quote) return await confirmMesh(quote, wallet, connection, current)
      if (!/^\d{1,14}(?:\.\d{1,6})?$/.test(amount) || !parseUnits(amount, 6))
        throw Error('Enter a positive amount with up to six decimal places.')
      const result = await reviewMesh({
        chain,
        fromSolana,
        amount: parseUnits(amount, 6),
        solana: connection.account.address,
        evm: getAddress(account) as Hex,
      })
      current()
      setQuote(result)
    } catch (e) {
      if (id === version.current)
        setError(e instanceof Error ? e.message.split('\n')[0].slice(0, 170) : 'Check wallet activity and try again.')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  return (
    <>
      <styledEl.Field>
        Direction
        <select disabled={busy} value={fromSolana ? 'from' : 'to'} onChange={(e) => setFrom(e.target.value === 'from')}>
          <option value="from">From Solana</option>
          <option value="to">To Solana</option>
        </select>
      </styledEl.Field>
      <styledEl.Field>
        Other network
        <select disabled={busy} value={chain} onChange={(e) => setChain(e.target.value === '1' ? 1 : 42161)}>
          <option value={42161}>Arbitrum · USDT0</option>
          <option value={1}>Ethereum · USDT</option>
        </select>
      </styledEl.Field>
      <Amount busy={busy} amount={amount} setAmount={setAmount} asset={fromSolana || chain === 1 ? 'USDT' : 'USDT0'} />
      <Web3Status hideConnectButton />
      {quote && <Terms quote={quote} />}
      <p>
        Bridge between your connected wallets through TENET. You need {fromSolana ? 'SOL' : 'ETH'} on the source network
        for fees.
      </p>
      {!connection ? (
        <SolanaWalletPicker />
      ) : !account ? (
        <ButtonPrimary onClick={connect}>Connect EVM wallet</ButtonPrimary>
      ) : (
        <>
          <ButtonPrimary disabled={busy || !wallet} onClick={() => void run(!!quote)}>
            {actionLabel(busy, actual !== chain, chain, quote)}
          </ButtonPrimary>
          {quote && (
            <button type="button" disabled={busy} onClick={() => void run(false)}>
              Refresh quote
            </button>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  )
}

export function MeshBridge(): ReactNode {
  const [saved, setSaved] = useState(readMesh)
  useEffect(() => {
    const refresh = (): void => setSaved(readMesh())
    window.addEventListener(MESH_KEY, refresh)
    window.addEventListener('storage', refresh)
    refresh()
    return () => {
      window.removeEventListener(MESH_KEY, refresh)
      window.removeEventListener('storage', refresh)
    }
  }, [])
  if (!TENET_ENABLED || isIframe() || isInjectedWidget()) return null
  return (
    <styledEl.Card as="details" open={saved !== null}>
      <summary>Bridge USDT with TENET</summary>
      <styledEl.Stack>
        {saved === undefined ? (
          <p role="alert">Transfer history is unreadable. Check both wallets before continuing.</p>
        ) : saved ? (
          <MeshRecovery key={saved.hash} saved={saved} />
        ) : (
          <MeshForm />
        )}
      </styledEl.Stack>
    </styledEl.Card>
  )
}
