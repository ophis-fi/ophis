import { useEffect, useState, type ReactNode } from 'react'

import { ButtonPrimary } from '@cowprotocol/ui'

import { formatUnits } from 'viem'

import { MESH_KEY, meshStatus, saveMesh, type SavedMesh } from 'modules/tenet'

import * as styledEl from '../pure/NativeSolana.styled'

export function MeshRecovery({ saved }: { saved: SavedMesh }): ReactNode {
  const [result, setResult] = useState<Awaited<ReturnType<typeof meshStatus>>>()
  const [hash, setHash] = useState('')
  const [manual, setManual] = useState('')
  const [error, setError] = useState('')
  const [checked, setChecked] = useState(false)
  useEffect(() => {
    if (!saved.hash) return
    let live = true
    let timer: number
    const poll = async (): Promise<void> => {
      try {
        const next = await meshStatus(saved, manual)
        if (!live) return
        setResult(next)
        setError(manual && !next.delivered ? 'Destination receipt not verified. Check the transaction.' : '')
        if (next.delivered) return
      } catch {
        if (live) setError('Source transaction not yet verified. Check wallet activity and allow time for finality.')
      }
      if (live) timer = window.setTimeout(poll, 20000)
    }
    void poll()
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [saved, manual])
  const update = async (next: SavedMesh | null): Promise<void> => {
    try {
      await navigator.locks.request(MESH_KEY, { ifAvailable: true }, (lock) => {
        if (!lock) throw Error('Transfer in progress.')
        saveMesh(saved, next)
      })
    } catch {
      setError('Could not update tracking. Check the hash or wait for the wallet to finish.')
    }
  }
  const resume = (): void => {
    if (result) setManual(hash.trim())
    else void update({ ...saved, hash: hash.trim() })
    setHash('')
  }
  const network = saved.chain === 1 ? 'Ethereum' : 'Arbitrum'
  const pending = saved.hash ? 'Checking source transaction' : 'Check your wallet for the source transaction'
  const status = result?.delivered ? 'Delivery verified' : result ? 'Source confirmed. Verifying delivery…' : pending
  const route = saved.fromSolana ? 'Solana to ' + network : network + ' to Solana'
  return (
    <>
      <p role="status">{`${status} · ${formatUnits(BigInt(saved.amount), 6)} USDT · ${route}`}</p>
      <span>Source wallet</span>
      <code>{saved.fromSolana ? saved.solana : saved.evm}</code>
      <span>Recipient</span>
      <code>{saved.fromSolana ? saved.evm : saved.solana}</code>
      {saved.hash && <code>Source transaction {saved.hash}</code>}
      {result && <code>Message ID {result.guid}</code>}
      {result?.delivered ? (
        <code>Destination transaction {result.delivered}</code>
      ) : (
        <>
          <p>Do not send again. Tracking resumes after reload. Find the transaction in your wallet.</p>
          <styledEl.Field>
            {result ? 'Destination transaction' : 'Source transaction'}
            <input value={hash} onChange={(e) => setHash(e.target.value)} autoComplete="off" />
          </styledEl.Field>
          <ButtonPrimary disabled={!hash.trim()} onClick={resume}>
            Verify transaction
          </ButtonPrimary>
          <label>
            <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} /> I checked both
            wallets. Removing tracking cannot cancel the transfer.
          </label>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <button type="button" disabled={!result?.delivered && !checked} onClick={() => void update(null)}>
        {result?.delivered ? 'Finish' : 'Stop tracking'}
      </button>
    </>
  )
}
