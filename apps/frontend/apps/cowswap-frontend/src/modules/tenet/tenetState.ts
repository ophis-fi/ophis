import { areAddressesEqual } from '@cowprotocol/cow-sdk'

import { TENET_ASSETS, deployment, tenetNetwork } from 'entities/tenet'
import { isAddress, maxUint64, zeroAddress, type Hex } from 'viem'
import { z } from 'zod'

export const TENET_KEY = 'ophis.tenet.v1'
const key = TENET_KEY
const address = z
  .string()
  .refine(isAddress)
  .refine((a) => !areAddressesEqual(a, zeroAddress))
  .transform((s) => s as Hex)
export const txHash = z
  .string()
  .regex(/^0x[0-9a-fA-F]{64}$/)
  .transform((s) => s as Hex)
const amount = z
  .string()
  .regex(/^[1-9]\d{0,19}$/)
  .refine((s) => BigInt(s) <= maxUint64)
const jobSchema = z.object({
  owner: address,
  source: z.number().int(),
  destination: z.number().int(),
  asset: z.enum(TENET_ASSETS),
  amount,
  drop: z
    .string()
    .regex(/^\d{1,39}$/)
    .refine((s) => BigInt(s) < 2n ** 128n),
  swap: z
    .object({ uid: z.string().regex(/^0x[0-9a-fA-F]{112}$/), sell: address, sellAmount: amount, minimum: amount })
    .optional(),
  transfer: z
    .object({
      fee: z.string().regex(/^[1-9]\d{0,77}$/),
      nonce: z.number().int().nonnegative(),
      hash: txHash.optional(),
    })
    .optional(),
})

export type Job = z.infer<typeof jobSchema>

// Undefined means unreadable. Keep the original data and block all new sends.
export function readJob(): Job | null | undefined {
  try {
    const raw = localStorage.getItem(key)
    if (raw === null) return null
    const job = jobSchema.parse(JSON.parse(raw))
    deployment(tenetNetwork(job.source), job.asset)
    deployment(tenetNetwork(job.destination), job.asset)
    if (job.source === job.destination || (!job.transfer && !job.swap)) throw new Error('Invalid saved TENET route')
    return job
  } catch {
    return undefined
  }
}

export function saveJob(job: Job | null): void {
  if (readJob() === undefined) throw new Error('TENET history unreadable. Check wallet activity first.')
  if (job) localStorage.setItem(key, JSON.stringify(jobSchema.parse(job)))
  else localStorage.removeItem(key)
  if (JSON.stringify(readJob()) !== JSON.stringify(job ? jobSchema.parse(job) : null))
    throw new Error('Could not verify transfer storage')
  window.dispatchEvent(new Event(key))
}

export async function locked(job: Job | null, run: () => Promise<void>): Promise<void> {
  if (!navigator.locks) throw new Error('Use a current browser with Web Locks to protect your transfer.')
  await navigator.locks.request(key, { ifAvailable: true }, async (lock) => {
    if (!lock || JSON.stringify(job ? jobSchema.parse(job) : null) !== JSON.stringify(readJob()))
      throw new Error('Another tab changed this transfer. Refresh to continue.')
    await run()
  })
}
