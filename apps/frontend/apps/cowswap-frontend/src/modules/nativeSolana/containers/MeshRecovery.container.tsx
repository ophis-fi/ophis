import { useAtomValue } from 'jotai'
import { useMemo, useState, type ReactNode } from 'react'

import { ButtonPrimary } from '@cowprotocol/ui'

import { atomWithQuery } from 'jotai-tanstack-query'
import { formatUnits } from 'viem'

import { MESH_KEY, meshStatus, saveMesh, type SavedMesh } from 'modules/tenet'

import * as styledEl from '../pure/NativeSolana.styled'
import * as form from '../pure/SwapForm.styled'

type Receipt = Awaited<ReturnType<typeof meshStatus>>
function verificationError(failed: boolean, manual: string, result?: Receipt): string {
  if (failed) return 'Source not verified. Check wallet activity and allow time for finality.'
  return manual && result && !result.delivered ? 'Destination receipt not verified. Check the transaction.' : ''
}
export function MeshRecovery({ saved }: { saved: SavedMesh }): ReactNode {
  const [hash, setHash] = useState('')
  const [manual, setManual] = useState('')
  const [error, setError] = useState('')
  const [checked, setChecked] = useState(false)
  const statusAtom = useMemo(
    () =>
      atomWithQuery<Receipt>(() => ({
        queryKey: [MESH_KEY, saved, manual],
        queryFn: () => meshStatus(saved, manual),
        enabled: !!saved.hash,
        retry: false,
        gcTime: 0,
        networkMode: 'always',
        refetchOnWindowFocus: false,
        refetchInterval: ({ state }) => (state.data?.delivered ? false : 20000),
      })),
    [saved, manual],
  )
  const { data: result, isError } = useAtomValue(statusAtom)
  const delivered = result?.delivered
  const sourceConfirmed = !!result || !!manual
  const warning = error || verificationError(isError, manual, result)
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
    setError('')
    if (sourceConfirmed) setManual(hash.trim())
    else void update({ ...saved, hash: hash.trim() })
    setHash('')
  }
  const network = saved.chain === 1 ? 'Ethereum' : 'Arbitrum'
  const pending = saved.hash ? 'Checking source transaction' : 'Check your wallet for the source transaction'
  const status = delivered ? 'Delivery verified' : result ? 'Source confirmed. Verifying delivery…' : pending
  const route = saved.fromSolana ? 'Solana to ' + network : network + ' to Solana'
  return (
    <>
      <p role="status">{`${status} · ${formatUnits(BigInt(saved.amount), 6)} USDT · ${route}`}</p>
      <code>Source wallet {saved.fromSolana ? saved.solana : saved.evm}</code>
      <code>Recipient {saved.fromSolana ? saved.evm : saved.solana}</code>
      {saved.hash && <code>Source transaction {saved.hash}</code>}
      {result && <code>Message ID {result.guid}</code>}
      {delivered ? (
        <code>Destination transaction {delivered}</code>
      ) : (
        <>
          <p>Do not send again. Tracking resumes after reload. Find the transaction in your wallet.</p>
          <styledEl.Field>
            {sourceConfirmed ? 'Destination transaction' : 'Source transaction'}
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
      {warning && <p role="alert">{warning}</p>}
      <form.SmallButton type="button" disabled={!delivered && !checked} onClick={() => void update(null)}>
        {delivered ? 'Finish' : 'Stop tracking'}
      </form.SmallButton>
    </>
  )
}
