import { areAddressesEqual } from '@cowprotocol/cow-sdk'

import { checkMeshSignature, meshTerms, solanaMeshReceipt, type MeshTransfer } from '@ophis/solana-sdk'
import { isAddress, parseEventLogs, type Hex } from 'viem'
import { z } from 'zod'

import { meshCall } from './mesh.service'
import { TENET_ABI } from './tenet.const'
import { client, finalized } from './tenetClient.service'
import { txHash } from './tenetState'

export const MESH_KEY = 'ophis:tenet:solana:1'
const integer = z.string().regex(/^[1-9]\d{0,19}$/)
const schema = z.object({
  chain: z.union([z.literal(1), z.literal(42161)]),
  fromSolana: z.boolean(),
  solana: z.string().max(44),
  evm: z
    .string()
    .refine(isAddress)
    .transform((v) => v as Hex),
  amount: integer,
  fee: integer,
  nonce: z.number().int().nonnegative().optional(),
  hash: z.string().max(88).optional(),
})

export type SavedMesh = z.infer<typeof schema>
export function transferOf(saved: SavedMesh): MeshTransfer {
  return {
    chain: saved.chain,
    fromSolana: saved.fromSolana,
    solana: saved.solana,
    evm: saved.evm,
    amount: BigInt(saved.amount),
  }
}

export function readMesh(): SavedMesh | null | undefined {
  try {
    const raw = localStorage.getItem(MESH_KEY)
    if (raw === null) return null
    const job = schema.parse(JSON.parse(raw))
    meshTerms(transferOf(job))
    if (job.fromSolana) {
      if (!job.hash || job.nonce !== undefined) return undefined
      checkMeshSignature(job.hash)
    } else {
      if (job.nonce === undefined) return undefined
      if (job.hash) txHash.parse(job.hash)
    }
    return job
  } catch {
    return undefined
  }
}

export function saveMesh(expected: SavedMesh | null, job: SavedMesh | null): void {
  if (JSON.stringify(readMesh()) !== JSON.stringify(expected ? schema.parse(expected) : null))
    throw Error('Transfer history changed. Reload first.')
  if (job) localStorage.setItem(MESH_KEY, JSON.stringify(schema.parse(job)))
  else localStorage.removeItem(MESH_KEY)
  window.dispatchEvent(new Event(MESH_KEY))
  if (JSON.stringify(readMesh()) !== JSON.stringify(job ? schema.parse(job) : null))
    throw Error('Could not verify transfer storage.')
}

async function destination(guid: Hex): Promise<string | undefined> {
  const response = await fetch('https://scan.layerzero-api.com/v1/messages/guid/' + guid, {
    credentials: 'omit',
    signal: AbortSignal.timeout(10000),
  })
  if (!response.ok) return
  const result = z
    .object({ data: z.array(z.object({ destination: z.object({ tx: z.object({ txHash: z.string().max(88) }) }) })) })
    .safeParse(await response.json())
  return result.data?.data[0]?.destination.tx.txHash
}

async function evmReceipt(saved: SavedMesh, raw: string): Promise<Hex> {
  const t = transferOf(saved)
  const { pool, received } = meshTerms(t)
  const rpc = client(t.chain)
  const hash = txHash.parse(raw)
  const receipt = await rpc.getTransactionReceipt({ hash })
  if (receipt.transactionHash !== hash || receipt.status !== 'success' || !(await finalized(t.chain, receipt)))
    throw Error('Check transaction success and finality.')
  const logs = receipt.logs.filter((log) => areAddressesEqual(log.address, pool))
  if (t.fromSolana) {
    const events = parseEventLogs({ abi: TENET_ABI, eventName: 'OFTReceived', logs })
    const [log] = events
    if (
      log &&
      [
        events.length === 1,
        log.args.srcEid === 30168,
        areAddressesEqual(log.args.toAddress, t.evm),
        log.args.amountReceivedLD === received,
      ].every(Boolean)
    )
      return log.args.guid
  } else {
    const tx = await rpc.getTransaction({ hash })
    const call = meshCall(t, BigInt(saved.fee))
    const events = parseEventLogs({ abi: TENET_ABI, eventName: 'OFTSent', logs })
    const [log] = events
    if (
      log &&
      [
        events.length === 1,
        log.args.dstEid === 30168,
        areAddressesEqual(log.args.fromAddress, t.evm),
        log.args.amountSentLD === t.amount,
        log.args.amountReceivedLD === received,
        areAddressesEqual(tx.from, t.evm),
        tx.nonce === saved.nonce,
        areAddressesEqual(tx.to, pool),
        tx.input === call.data,
        tx.value === call.value,
      ].every(Boolean)
    )
      return log.args.guid
  }
  throw Error('Wrong TENET receipt.')
}

export async function meshStatus(job: SavedMesh, manual?: string): Promise<{ guid: Hex; delivered?: string }> {
  if (!job.hash) throw Error('Enter your source transaction hash.')
  const sol = (hash: string): Promise<Hex> => solanaMeshReceipt(transferOf(job), hash, BigInt(job.fee))
  const guid = await (job.fromSolana ? sol(job.hash) : evmReceipt(job, job.hash))
  const hash = manual || (await destination(guid).catch(() => undefined))
  if (hash) {
    const found = await (job.fromSolana ? evmReceipt(job, hash) : sol(hash)).catch(() => undefined)
    if (found === guid) return { guid, delivered: hash }
  }
  return { guid }
}
