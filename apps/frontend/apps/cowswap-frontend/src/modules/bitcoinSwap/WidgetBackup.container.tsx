import { type ReactNode, useState } from 'react'

import { MAX_BACKUP_SIZE } from './bitcoinSwap.const'

import type { Session } from './bitcoinSession.service'

// Existing widget sandboxes can silently discard downloads. Verify the exported copy before funding.
export function WidgetBackup({
  session,
  run,
  setSaved,
}: {
  session: Pick<Session, 'backup'>
  run(fn: () => Promise<void>): void
  setSaved(value: boolean): void
}): ReactNode {
  const [backup, setBackup] = useState('')
  const [mismatch, setMismatch] = useState(false)
  if (!backup)
    return (
      <button
        type="button"
        onClick={() =>
          run(async () => {
            setMismatch(false)
            setSaved(false)
            setBackup(await session.backup())
          })
        }
      >
        Export encrypted backup
      </button>
    )
  return (
    <section>
      <label>
        Save this encrypted backup separately from your password. Keep a copy outside this site.
        <textarea readOnly spellCheck={false} value={backup} onFocus={(event) => event.currentTarget.select()} />
      </label>
      <label>
        Paste your saved copy to verify it
        <textarea
          autoComplete="off"
          spellCheck={false}
          maxLength={MAX_BACKUP_SIZE}
          value=""
          onChange={(event) => {
            const value = event.currentTarget.value
            const matches = value.length <= MAX_BACKUP_SIZE && value.trim() === backup
            setMismatch(!matches)
            if (matches) {
              setSaved(true)
              setBackup('')
            }
          }}
        />
      </label>
      {mismatch && <small role="alert">The backup does not match. Copy the full encrypted text.</small>}
    </section>
  )
}
