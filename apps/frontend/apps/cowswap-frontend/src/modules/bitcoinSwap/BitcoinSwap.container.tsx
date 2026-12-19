import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'

import { createPortal } from 'react-dom'

import { BitcoinHistory } from './BitcoinHistory.container'
import { BitcoinQuote, type Review } from './BitcoinQuote.container'
import { unlock, type OrderView, type Session } from './bitcoinSession.service'
import { VAULT_KEY } from './bitcoinSwap.constants'
import { Dialog } from './bitcoinSwap.styled'
import { looksLikeWalletSecret } from './bitcoinVault.service'

function UnlockPanel({
  history,
  run,
  start,
}: {
  history: boolean
  run(fn: () => Promise<void>): void
  start(password: string, backup?: string): Promise<void>
}): ReactNode {
  const [backup, setBackup] = useState<File>()
  const password = useRef<HTMLInputElement>(null)
  const repeat = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  let existing = false
  try {
    existing = localStorage.getItem(VAULT_KEY) !== null
  } catch {
    return <p role="alert">Enable browser storage for swap recovery.</p>
  }
  if (!navigator.locks || !crypto.subtle)
    return <p role="alert">Use a secure browser with Web Locks and Web Crypto for recovery.</p>
  const restore = history && !existing
  const fresh = !existing && !history
  const warning = 'Never enter a wallet seed phrase or private key.'
  return (
    <section
      onPaste={(event) => {
        if (looksLikeWalletSecret(event.clipboardData.getData('text'))) {
          event.preventDefault()
          setError(warning)
        }
      }}
    >
      <strong>{existing ? 'Unlock saved BTC swaps' : restore ? 'Restore BTC swaps' : 'Protect this swap'}</strong>
      <small>
        {fresh
          ? 'Create a separate password to encrypt your swap keys on this device. Save the encrypted backup before funding. Ophis cannot reset this password.'
          : 'Use your Ophis swap backup to check a payout or request a refund.'}{' '}
        {warning}
      </small>
      {restore && (
        <label>
          Encrypted Ophis backup file
          <input type="file" accept=".json" onChange={(e) => setBackup(e.target.files?.[0])} />
        </label>
      )}
      {(!restore || backup) && (
        <>
          <label>
            {fresh ? 'New swap password' : 'Swap backup password'}
            <input
              ref={password}
              type="password"
              autoComplete={fresh ? 'new-password' : 'current-password'}
              maxLength={256}
            />
          </label>
          {fresh && (
            <label>
              Repeat password · at least 12 characters
              <input ref={repeat} type="password" autoComplete="new-password" maxLength={256} />
            </label>
          )}
          {error && <small role="alert">{error}</small>}
          <button
            type="button"
            onClick={() => {
              const value = password.current?.value
              if (value && fresh && looksLikeWalletSecret(value)) {
                setError(warning)
                return
              }
              if (!value || (fresh && (value.length < 12 || value !== repeat.current?.value))) {
                setError('Check the password length and confirmation.')
                return
              }
              setError('')
              run(async () => {
                if (backup && (!backup.size || backup.size > 4100000)) throw Error('Invalid backup')
                await start(value, await backup?.text())
              })
            }}
          >
            {fresh ? 'Encrypt swap keys' : restore ? 'Restore backup' : 'Unlock swaps'}
          </button>
        </>
      )}
    </section>
  )
}

interface RecoveryState {
  dialog: React.RefObject<HTMLDialogElement | null>
  running: React.RefObject<boolean>
  busy: boolean
  message: string
  history: boolean
  session?: Session
  orders: OrderView[]
  saved: boolean
  setSaved(value: boolean): void
  start(password: string, backup?: string): Promise<void>
  created(): void
  touch(): void
  run(fn: () => Promise<void>): void
}

interface Props {
  review?: Review
  close(): void
}

function useRecovery({ close, review }: Props): RecoveryState {
  const dialog = useRef<HTMLDialogElement>(null)
  const active = useRef<Session>(undefined)
  const mounted = useRef(false)
  const running = useRef(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [history, setHistory] = useState(!review)
  const [orders, setOrders] = useState<OrderView[]>([])
  const [saved, setSaved] = useState(false)
  const session = active.current
  const lastUse = useRef(Date.now())
  const touch = (): void => {
    lastUse.current = Date.now()
  }

  useEffect(() => {
    mounted.current = true
    const node = dialog.current
    node?.showModal()
    return () => {
      mounted.current = false
      node?.close()
      if (!running.current) active.current?.close()
    }
  }, [])

  usePolling(session, close, running, mounted, lastUse, setOrders, setMessage)

  const run = useCallback((fn: () => Promise<void>): void => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setMessage('')
    void (async () => {
      try {
        await fn()
      } catch {
        setMessage(
          active.current
            ? 'Could not complete the request. Refresh status and check the wallet before retrying.'
            : 'Could not unlock. Check the password, backup, connection and other tabs.',
        )
      } finally {
        try {
          if (active.current && mounted.current) setOrders(await active.current.read())
        } catch {
          setMessage('Order verification failed. Keep the backup and lock recovery.')
          setOrders([])
        }
        running.current = false
        if (!mounted.current) active.current?.close()
        touch()
        setBusy(false)
      }
    })()
  }, [])
  async function start(password: string, backup?: string): Promise<void> {
    active.current = await unlock(password, backup)
    if (active.current.restored) setHistory(true)
  }
  function created(): void {
    setSaved(false)
    setHistory(true)
  }
  return {
    dialog,
    running,
    busy,
    message,
    history,
    session,
    orders,
    saved,
    setSaved,
    start,
    created,
    touch,
    run,
  }
}

export function BitcoinSwap(props: Props): ReactNode {
  const state = useRecovery(props)
  const { busy, history, session, orders, run, message, touch } = state
  const { dialog, running, created, start, saved, setSaved } = state
  return createPortal(
    <Dialog
      aria-label="Bitcoin swaps"
      ref={dialog}
      onPointerDown={touch}
      onKeyDown={touch}
      onCancel={(e) => {
        e.preventDefault()
        if (!running.current) props.close()
      }}
    >
      <header>
        <h2>{history ? 'BTC swaps and backups' : 'Review swap'}</h2>
        <button type="button" disabled={busy} onClick={props.close}>
          {session ? 'Lock and close' : 'Close'}
        </button>
      </header>
      {busy && <small role="status">Checking swap details…</small>}
      {message && <p role="alert">{message}</p>}
      <fieldset disabled={busy}>
        {!history && props.review && (
          <BitcoinQuote {...props.review} close={props.close} run={run} session={session} created={created} />
        )}
        {!session ? (
          <UnlockPanel history={history} run={run} start={start} />
        ) : (
          history && (
            <>
              {session.restored && <small>Recovery only. Never pay an order again from a backup.</small>}
              <small>
                Keep this panel open for tracking. Claim or refund when available. Closing locks recovery and pauses
                tracking. Recovery also locks after 15 minutes without interaction.
              </small>
              <button type="button" onClick={() => run(() => download(session, setSaved))}>
                Download encrypted backup
              </button>
              <button
                type="button"
                onClick={() =>
                  run(async () => {
                    await session.read(true)
                  })
                }
              >
                Refresh status
              </button>
              {!orders.length && <p>No verified orders on this device.</p>}
              {orders.map((order) => (
                <BitcoinHistory
                  key={order.id}
                  session={session}
                  run={run}
                  order={order}
                  close={props.close}
                  saved={saved}
                />
              ))}
            </>
          )
        )}
      </fieldset>
    </Dialog>,
    document.body,
  )
}

function usePolling(
  session: Session | undefined,
  close: () => void,
  running: React.RefObject<boolean>,
  mounted: React.RefObject<boolean>,
  lastUse: { current: number },
  setOrders: (orders: OrderView[]) => void,
  setMessage: (message: string) => void,
): void {
  useEffect(() => {
    if (!session) return
    let reading = false
    const interval = setInterval(() => {
      if (running.current || reading) return
      if (Date.now() - lastUse.current > 15 * 60000) {
        close()
        return
      }
      reading = true
      void session
        .read(true)
        .then((views) => {
          if (!running.current && mounted.current) setOrders(views)
        })
        .catch(() => {
          setOrders([])
          setMessage('Could not verify the order. Lock and reopen recovery.')
        })
        .finally(() => {
          reading = false
        })
    }, 15000)
    return () => clearInterval(interval)
  }, [session, close, running, mounted, lastUse, setOrders, setMessage])
}

async function download(session: Session, setSaved: (value: boolean) => void): Promise<void> {
  const url = URL.createObjectURL(new Blob([await session.backup()], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'ophis-bitcoin-' + Date.now() + '.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
  setSaved(true)
}
