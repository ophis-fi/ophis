import { areAddressesEqual } from '@cowprotocol/cow-sdk'

import { getAddress, type Address, type PublicClient } from 'viem'

type Reader = Pick<PublicClient, 'getChainId' | 'request'>

export async function bridgeCode(client: Reader, chain: number, owner: Address): Promise<string> {
  const [id, code] = await Promise.all([
    client.getChainId(),
    client.request({ method: 'eth_getCode', params: [owner, 'latest'] }),
  ])
  if (id !== chain || typeof code !== 'string' || !/^0x(?:[\da-fA-F]{2})*$/.test(code))
    throw new Error('Unable to verify wallet on the selected network.')
  return code.toLowerCase()
}

export function assertBridgeDelegate(prior?: Address, current?: Address): void {
  if (!prior && !current) return
  if (!prior || !current || !areAddressesEqual(prior, current))
    throw new Error('Destination delegation changed. Review the new quote.')
}

// Only token delivery to the same EOA can accept an EIP-7702 designation.
// Never execute a native drop or a composed call against delegated code.
export async function bridgeDelegate(
  client: (id: number) => Reader,
  { source, destination, owner }: { source: number; destination: number; owner: Address },
  tokenOnly: boolean,
): Promise<Address | undefined> {
  const target = client(destination)
  const [sender, recipient] = await Promise.all([
    bridgeCode(client(source), source, owner),
    bridgeCode(target, destination, owner),
  ])
  if (sender !== '0x') throw new Error('Direct bridges require personal wallets without code on the source network.')
  if (recipient === '0x') return
  if (!tokenOnly || !/^0xef0100(?!0{40}$)[a-f0-9]{40}$/.test(recipient))
    throw new Error('This destination wallet cannot receive this direct bridge transfer.')
  const delegate = getAddress('0x' + recipient.slice(8))
  const code = await bridgeCode(target, destination, delegate)
  if (code === '0x' || code.startsWith('0xef0100')) throw new Error('Unable to verify destination wallet delegation.')
  return delegate
}
