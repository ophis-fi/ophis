import { areAddressesEqual } from '@cowprotocol/cow-sdk'

import { checkMeshSignature, meshTerms, solanaMeshReceipt, type MeshTransfer } from '@ophis/solana-sdk'
import { isAddress, parseEventLogs, type Hex } from 'viem'
import { z } from 'zod'

import { meshCall } from './mesh.service'
import { TENET_ABI } from './tenet.const'
import { client, finalized } from './tenetClient.service'
import { txHash } from './tenetState'

export const MESH_KEY = 'ophisTenetSolana:v0'
const integer = z.string().regex(/^[1-9]\d{0,19}$/)
const schema = z.object({
  chain: z.union([z.literal(1), z.literal(42161)]),
  fromSolana: z.boolean(),
  solana: z.string().max(44),
  evm: z.custom<Hex>((v) => typeof v === 'string' && isAddress(v)),
  amount: integer,
  fee: integer,
  nonce: z.number().int().nonnegative().optional(),
  hash: z.string().max(88).optional(),
})

export type SavedMesh = z.infer<typeof schema>
export function transferOf(saved: SavedMesh): MeshTransfer {
  const { chain, fromSolana, solana, evm, amount } = saved
  return { chain, fromSolana, solana, evm, amount: BigInt(amount) }
}

function checkedJob(value: unknown): SavedMesh {
  const job = schema.parse(value)
  meshTerms(transferOf(job))
  if (job.fromSolana !== (job.nonce === undefined)) throw Error('Incorrect source chain.')
  if (job.fromSolana) checkMeshSignature(job.hash ?? '')
  else if (job.hash !== undefined) txHash.parse(job.hash)
  return Object.freeze(job)
}

export function readMesh(): SavedMesh | null | undefined {
  try {
    const raw = localStorage.getItem(MESH_KEY)
    return raw === null ? null : checkedJob(JSON.parse(raw))
  } catch {
    return undefined
  }
}

export function saveMesh(expected: SavedMesh | null, job: SavedMesh | null): void {
  if (JSON.stringify(readMesh()) !== JSON.stringify(expected ? schema.parse(expected) : null))
    throw Error('Transfer history changed. Reload first.')
  if (job) localStorage.setItem(MESH_KEY, JSON.stringify(checkedJob(job)))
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
  const matchesHash = receipt.transactionHash.toLowerCase() === hash.toLowerCase()
  if (![matchesHash, receipt.status === 'success', await finalized(t.chain, receipt)].every(Boolean))
    throw Error('Check transaction success and finality.')
  const logs = receipt.logs.filter((log) => areAddressesEqual(log.address, pool))
  const name = t.fromSolana ? 'OFTReceived' : 'OFTSent'
  const [event, extra] = parseEventLogs({ abi: TENET_ABI, eventName: name, logs })
  if (!event || extra || event.args.amountReceivedLD !== received) throw Error('Missing matching transfer event.')
  if (event.eventName === 'OFTReceived') {
    const { guid, srcEid, toAddress } = event.args
    if (srcEid === 30168 && areAddressesEqual(toAddress, t.evm)) return guid
  } else {
    const tx = await rpc.getTransaction({ hash })
    const call = meshCall(t, BigInt(saved.fee))
    const { guid, dstEid, fromAddress, amountSentLD } = event.args
    const matches = [dstEid === 30168, areAddressesEqual(fromAddress, t.evm), amountSentLD === t.amount]
    const sender = [areAddressesEqual(tx.from, t.evm), tx.nonce === saved.nonce]
    const payload = [areAddressesEqual(tx.to, pool), tx.input === call.data, tx.value === call.value]
    if ([...matches, ...sender, ...payload].every(Boolean)) return guid
  }
  throw Error('Wrong TENET receipt.')
}

const finalizedSources = new WeakMap<SavedMesh, Hex>()
export async function meshStatus(job: SavedMesh, manual?: string): Promise<{ guid: Hex; delivered?: string }> {
  if (!job.hash) throw Error('Enter your source transaction hash.')
  const sol = (hash: string): Promise<Hex> => solanaMeshReceipt(transferOf(job), hash, BigInt(job.fee))
  const guid = finalizedSources.get(job) ?? (await (job.fromSolana ? sol(job.hash) : evmReceipt(job, job.hash)))
  if (Object.isFrozen(job)) finalizedSources.set(job, guid)
  const hash = manual || (await destination(guid).catch(() => undefined))
  if (hash) {
    const found = await (job.fromSolana ? evmReceipt(job, hash) : sol(hash)).catch(() => undefined)
    if (found === guid) return { guid, delivered: hash }
  }
  return { guid }
}
