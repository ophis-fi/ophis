import { useAtomValue, useStore } from 'jotai'
import { atomWithStorage } from 'jotai/utils'
import { useState, useLayoutEffect, useRef, type ReactNode } from 'react'

import { isIframe, isInjectedWidget } from '@cowprotocol/common-utils'
import { ButtonPrimary } from '@cowprotocol/ui'
import { useWalletInfo } from '@cowprotocol/wallet'
import { useWalletChainId } from '@cowprotocol/wallet-provider'

import { meshTerms, supportsOphisProtectedSwap, type MeshChain } from '@ophis/solana-sdk'
import { solanaConnectionAtom } from 'entities/solana'
import { atomWithQuery } from 'jotai-tanstack-query'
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
  const evm = t.chain === 1 ? 'Ethereum' : 'Arbitrum'
  const delivery = t.fromSolana ? formatUnits(fee, 9) + ' SOL' : formatUnits(fee, 18) + ' ETH'
  const cost = gas === undefined ? 'Wallet shows Solana fee.' : `Next step gas estimate ${formatUnits(gas, 18)} ETH.`
  const source = t.fromSolana ? 'USDT from Solana' : asset + ' from ' + evm
  const destination = t.fromSolana ? asset + ' on ' + evm : 'USDT on Solana'
  return (
    <>
      <p>{`Send ${formatUnits(t.amount, 6)} ${source}`}</p>
      <code>{t.fromSolana ? t.solana : t.evm}</code>
      <p>{`Receive ${formatUnits(received, 6)} ${destination}`}</p>
      <code>{t.fromSolana ? t.evm : t.solana}</code>
      <p>{`Transfer fee ${formatUnits(t.amount - received, 6)} USDT included. Delivery costs ${delivery} extra.`}</p>
      <p>{cost}</p>
      {approval !== undefined && (
        <code>{`Set allowance for ${pool} to ${formatUnits(approval, 6)} ${asset}. Review before sending.`}</code>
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
async function quoteOf(store: ReturnType<typeof useStore>, t: MeshQuote['transfer']): Promise<MeshQuote | undefined> {
  const query = atomWithQuery<MeshQuote>(() => ({
    queryKey: [MESH_KEY, t.chain, t.fromSolana, t.solana, t.evm, String(t.amount)],
    queryFn: () => reviewMesh(t),
    enabled: false,
    networkMode: 'always',
    retry: false,
    gcTime: 0,
  }))
  return (await store.get(query).refetch({ throwOnError: true })).data
}
function MeshForm(): ReactNode {
  const store = useStore()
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
      const solana = connection.account.address
      const evm = getAddress(account) as Hex
      const result = await quoteOf(store, { chain, fromSolana, amount: parseUnits(amount, 6), solana, evm })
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
      <styledEl.Field>
        Amount in {fromSolana || chain === 1 ? 'USDT' : 'USDT0'}
        <input disabled={busy} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </styledEl.Field>
      <Web3Status hideConnectButton />
      {quote && <Terms quote={quote} />}
      <p>{`Bridge between your connected wallets. Keep ${fromSolana ? 'SOL' : 'ETH'} for fees.`}</p>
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

function readOnly(): never {
  throw Error('Use saveMesh under the transfer lock.')
}

const historyAtom = atomWithStorage<ReturnType<typeof readMesh>>(
  MESH_KEY,
  null,
  {
    getItem: readMesh,
    setItem: readOnly,
    removeItem: readOnly,
    subscribe: (_, update) => {
      const refresh = (e: Event): void => {
        if (!(e instanceof StorageEvent) || !e.key || e.key === MESH_KEY) update(readMesh())
      }
      const controller = new AbortController()
      for (const key of [MESH_KEY, 'storage']) window.addEventListener(key, refresh, { signal: controller.signal })
      return () => controller.abort()
    },
  },
  { getOnInit: true },
)

export function MeshBridge(): ReactNode {
  const saved = useAtomValue(historyAtom)
  if (!TENET_ENABLED || isIframe() || isInjectedWidget()) return null
  if (saved === undefined) return <p role="alert">Cannot read bridge history. Check both wallets before continuing.</p>
  return (
    <styledEl.Card as="details" open={saved !== null}>
      <summary>Bridge USDT with TENET</summary>
      <styledEl.Stack>
        {saved ? <MeshRecovery key={JSON.stringify(saved)} saved={saved} /> : <MeshForm />}
      </styledEl.Stack>
    </styledEl.Card>
  )
}
