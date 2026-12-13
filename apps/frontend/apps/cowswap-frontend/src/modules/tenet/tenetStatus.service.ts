import { areAddressesEqual } from '@cowprotocol/cow-sdk'

import { deployment, tenetNetwork } from 'entities/tenet'
import { parseEventLogs, type Hex, type TransactionReceipt } from 'viem'
import { z } from 'zod'

import { TENET_ABI } from './tenet.const'
import { bridgeCall, client, finalized } from './tenetClient.service'
import { txHash, type Job } from './tenetState'
import { settled } from './tenetSwap.service'

export interface Progress {
  text: string
  done?: boolean
  amount?: bigint
  guid?: Hex
  hash?: Hex
}

export function sent(job: Job, receipt: TransactionReceipt): Hex {
  const { oft } = deployment(tenetNetwork(job.source), job.asset)
  const events = parseEventLogs({ abi: TENET_ABI, eventName: 'OFTSent', logs: receipt.logs }).filter((log) =>
    areAddressesEqual(log.address, oft),
  )
  const event = events[0]?.args
  if (
    !event ||
    events.length !== 1 ||
    receipt.status !== 'success' ||
    !areAddressesEqual(event.fromAddress, job.owner) ||
    event.dstEid !== tenetNetwork(job.destination).eid ||
    event.amountSentLD !== BigInt(job.amount) ||
    event.amountReceivedLD !== BigInt(job.amount)
  )
    throw new Error('Source event does not match your transfer.')
  return event.guid
}

export function received(job: Job, guid: Hex, receipt: TransactionReceipt): boolean {
  const { oft } = deployment(tenetNetwork(job.destination), job.asset)
  const events = parseEventLogs({ abi: TENET_ABI, eventName: 'OFTReceived', logs: receipt.logs }).filter(
    (log) => areAddressesEqual(log.address, oft) && log.args.guid === guid,
  )
  const event = events[0]?.args
  return (
    !!event &&
    events.length === 1 &&
    receipt.status === 'success' &&
    areAddressesEqual(event.toAddress, job.owner) &&
    event.srcEid === tenetNetwork(job.source).eid &&
    event.amountReceivedLD === BigInt(job.amount)
  )
}

async function destinationHash(guid: Hex): Promise<Hex | undefined> {
  const response = await fetch('https://scan.layerzero-api.com/v1/messages/guid/' + guid, {
    signal: AbortSignal.timeout(10000),
    credentials: 'omit',
  })
  if (!response.ok) return undefined
  const hint = z
    .object({ data: z.array(z.object({ destination: z.object({ tx: z.object({ txHash }) }) })) })
    .safeParse(await response.json())
  return hint.success ? hint.data.data[0]?.destination.tx.txHash : undefined
}

async function deliveryStatus(job: Job, guid: Hex, manual?: string): Promise<Progress> {
  const hash = manual ? txHash.parse(manual) : await destinationHash(guid).catch(() => undefined)
  if (!hash) return { guid, text: 'Source confirmed. Waiting for delivery.' }
  const receipt = await client(job.destination).getTransactionReceipt({ hash })
  if (!received(job, guid, receipt)) throw new Error('Destination event does not match this message.')
  if (!(await finalized(job.destination, receipt))) return { guid, text: 'Waiting for destination finality.' }
  return {
    guid,
    text: 'Token delivery confirmed on ' + tenetNetwork(job.destination).chain.name + '.',
    hash,
    done: true,
  }
}

export async function progress(job: Job, manual?: string, destination?: string): Promise<Progress> {
  const { transfer, source } = job
  if (!transfer) return swapProgress(job, manual)
  const hash = manual ? txHash.parse(manual) : transfer.hash
  if (!hash)
    return { text: 'Wallet response missing. Check wallet activity and enter the transaction hash. Do not send again.' }
  const rpc = client(source)
  const tx = await rpc.getTransaction({ hash })
  if (!areAddressesEqual(tx.from, job.owner) || tx.nonce !== transfer.nonce)
    throw new Error('Check the sender and nonce.')
  const receipt = await rpc.getTransactionReceipt({ hash })
  if (!(await finalized(source, receipt))) return { text: 'Waiting for source finality.' }
  if (receipt.status === 'reverted') return { done: true, text: 'Source transaction reverted. No transfer was sent.' }
  const call = bridgeCall(job, BigInt(transfer.fee))
  if (![areAddressesEqual(tx.to, call.to), tx.input === call.data, tx.value === call.value].every(Boolean))
    return {
      done: true,
      text: 'A different transaction used this nonce. Check wallet activity before starting another transfer.',
    }
  const guid = sent(job, receipt)
  return deliveryStatus(job, guid, destination).catch(() => ({
    guid,
    text: 'Source confirmed. Destination receipt not verified. Check the destination transaction hash or retry later.',
  }))
}
async function swapProgress(job: Job, manual?: string): Promise<Progress> {
  const amount = await settled(job, manual)
  if (amount) return { text: 'Swap settled. Review the transfer from your wallet.', amount }
  const expiry = BigInt('0x' + job.swap?.uid.slice(-8))
  if (
    BigInt(Math.floor(Date.now() / 1000)) > expiry &&
    (await client(job.source).getBlock({ blockTag: 'finalized' })).timestamp > expiry
  )
    return { done: true, text: 'Order expired. Check your wallet for any unindexed settlement before trying again.' }
  return { text: 'Waiting for the source swap to settle.' }
}
