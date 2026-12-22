import { type ReactNode, useRef, useState } from 'react'

import { isIframe } from '@cowprotocol/common-utils'

import { createPortal } from 'react-dom'

import { BitcoinHistory } from './BitcoinHistory.container'
import { BitcoinQuote } from './BitcoinQuote.container'
import { storedVault } from './bitcoinStorage.service'
import { MAX_BACKUP_SIZE } from './bitcoinSwap.const'
import { Dialog } from './bitcoinSwap.styled'
import { looksLikeWalletSecret } from './bitcoinVault.service'
import { useBitcoinRecovery, type BitcoinRecoveryProps } from './useBitcoinRecovery'
import { WidgetBackup } from './WidgetBackup.container'

import type { Session } from './bitcoinSession.service'

function RestoreInput({
  backup,
  setBackup,
  text,
  setText,
}: {
  backup?: File
  setBackup(file?: File): void
  text: string
  setText(value: string): void
}): ReactNode {
  return (
    <>
      <label>
        Encrypted Ophis backup file
        <input type="file" accept=".json" disabled={!!text} onChange={(e) => setBackup(e.target.files?.[0])} />
      </label>
      {!backup && (
        <label>
          Or paste your encrypted backup
          <textarea
            autoComplete="off"
            spellCheck={false}
            maxLength={MAX_BACKUP_SIZE}
            value={text}
            onChange={(event) => setText(event.target.value.trim())}
          />
        </label>
      )}
    </>
  )
}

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
  const [text, setText] = useState('')
  const password = useRef<HTMLInputElement>(null)
  const repeat = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  let existing = false
  try {
    existing = storedVault() !== null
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
      {restore && <RestoreInput backup={backup} setBackup={setBackup} text={text} setText={setText} />}
      {error && <small role="alert">{error}</small>}
      {(!restore || backup || text) && (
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
                if (backup && (!backup.size || backup.size > MAX_BACKUP_SIZE)) throw Error('Invalid backup')
                await start(value, backup ? await backup.text() : text || undefined)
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

export function BitcoinSwap(props: BitcoinRecoveryProps & { allowFunding: boolean }): ReactNode {
  const state = useBitcoinRecovery(props)
  const { busy, session, orders, run, message, touch } = state
  const history = state.history || !props.allowFunding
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
              {!props.allowFunding && <small>Recovery only. New payments are disabled.</small>}
              {session.restored && <small>Recovery only. Never pay an order again from a backup.</small>}
              <small>
                Keep this panel open for tracking. Claim or refund when available. Closing locks recovery and pauses
                tracking. Recovery also locks after 15 minutes without interaction.
              </small>
              {isIframe() ? (
                <WidgetBackup session={session} run={run} setSaved={setSaved} />
              ) : (
                <button type="button" onClick={() => run(() => download(session, setSaved))}>
                  Download encrypted backup
                </button>
              )}
              <button type="button" onClick={state.refresh}>
                Refresh status
              </button>
              {!orders.length && <p>No verified orders on this device.</p>}
              {orders.map((order) =>
                'unverified' in order ? (
                  <p role="alert" key={order.id}>
                    Could not verify order {order.id}. Actions are disabled for this order. Refresh its status before
                    continuing.
                  </p>
                ) : (
                  <BitcoinHistory
                    key={order.id}
                    session={session}
                    run={run}
                    order={order}
                    close={props.close}
                    allowFunding={props.allowFunding}
                    saved={saved}
                  />
                ),
              )}
            </>
          )
        )}
      </fieldset>
    </Dialog>,
    document.body,
  )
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
