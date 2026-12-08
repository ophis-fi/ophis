import { areAddressesEqual, getAddressKey } from '@cowprotocol/cow-sdk'
import { appendOphisBaseBuilderCode } from '@cowprotocol/wallet-provider'

import { PAXOS_PATH_ABI, paxosPathNetwork, paxosPathToken } from 'entities/paxosPath'
import {
  BaseError,
  ChainMismatchError,
  encodeFunctionData,
  erc20Abi,
  ExecutionRevertedError,
  numberToHex,
  recoverMessageAddress,
  type Address,
  type Hex,
  type WalletClient,
} from 'viem'

import {
  assertPaxosPathQuote,
  paxosPathBurnData,
  paxosPathClient,
  paxosPathTokenAmount,
  type PaxosPathQuote,
  type PaxosPathTransfer,
} from './paxosPath.service'
import { type PaxosPathClaim } from './paxosPathAttestation.service'
import { assertPaxosPathRoute } from './paxosPathRoute.service'

function isUnknownChain(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 4902
}

export async function switchPaxosPathChain(wallet: WalletClient, chainId: number): Promise<void> {
  const { chain } = paxosPathNetwork(chainId)
  try {
    await wallet.switchChain({ id: chain.id })
  } catch (error) {
    if (!isUnknownChain(error instanceof BaseError ? error.walk(isUnknownChain) : error)) throw error
    await wallet.addChain({ chain })
    await wallet.switchChain({ id: chain.id })
  }
}

async function assertPaxosPathWallet(wallet: WalletClient, owner: Address, chainId: number): Promise<void> {
  const [id, accounts] = await Promise.all([wallet.getChainId(), wallet.getAddresses()])
  if (id !== chainId || !accounts[0] || !areAddressesEqual(accounts[0], owner))
    throw new Error('Wallet account or network changed. Review the bridge again.')
}

// Simulates the exact calldata that will be signed, then keeps a gas margin.
async function assertPaxosPathGas(chainId: number, owner: Address, to: Address, data: Hex): Promise<void> {
  const client = paxosPathClient(chainId)
  const [gas, gasPrice, balance] = await Promise.all([
    client.estimateGas({ account: owner, to, data, value: 0n }).catch((error: unknown) => {
      // The messenger and the token revert with custom errors, which arrive without a readable reason.
      if (error instanceof BaseError && error.walk((cause) => cause instanceof ExecutionRevertedError))
        throw new Error(
          'Paxos PATH rejected this transaction in simulation, so nothing was sent. The route may be paused or at its limit. Try again shortly.',
        )
      throw error
    }),
    client.getGasPrice(),
    client.getBalance({ address: owner }),
  ])
  if (balance < gas * gasPrice * 2n) throw new Error('Leave enough native currency to pay transaction gas')
}

// ponytail: proven for this page load only; a new page asks once more.
const keyHolders = new Set<string>()

// An address that has sent nothing yet and has no code can also be a smart account not deployed
// yet, which Paxos does not take as sender. Only a key signs a message that recovers to it.
async function assertPaxosPathKey(wallet: WalletClient, owner: Address): Promise<void> {
  if (keyHolders.has(getAddressKey(owner))) return
  const message = 'Confirm that this is a personal wallet before the Paxos PATH transfer. Signing sends nothing.'
  const signature = await wallet.signMessage({ account: owner, message })
  const signer = await recoverMessageAddress({ message, signature }).catch(() => undefined)
  if (!signer || !areAddressesEqual(signer, owner))
    throw new Error('Paxos PATH currently supports personal wallets without smart-account code only')
  keyHolders.add(getAddressKey(owner))
}

// The messenger burns from the caller: PATH needs no token approval.
export async function burnPaxosPath(
  wallet: WalletClient,
  quote: PaxosPathQuote,
  beforeSignature: (nonce: number) => Promise<void>,
): Promise<Hex> {
  assertPaxosPathQuote(quote)
  await assertPaxosPathWallet(wallet, quote.owner, quote.source)
  await assertPaxosPathRoute(quote)
  const source = paxosPathClient(quote.source)
  const [balance, ...codes] = await Promise.all([
    source.readContract({
      address: paxosPathToken(quote.source, quote.asset),
      abi: erc20Abi,
      functionName: 'balanceOf',
      args: [quote.owner],
    }),
    source.getCode({ address: quote.owner }),
    paxosPathClient(quote.destination).getCode({ address: quote.owner }),
  ])
  if (balance < paxosPathTokenAmount(quote.amount, quote.asset)) throw new Error('Insufficient token balance')
  // The recipient is fixed at burn. A smart account at this address need not exist, or have
  // the same owners, on the destination. Paxos also asks for a standard account as sender.
  if (codes.some((code) => code && code !== '0x'))
    throw new Error('Paxos PATH currently supports personal wallets without smart-account code only')
  const { chain, messenger } = paxosPathNetwork(quote.source)
  const data = appendOphisBaseBuilderCode(paxosPathBurnData(quote), quote.source)
  await assertPaxosPathGas(quote.source, quote.owner, messenger, data)
  // A lower bound for recovery, never the nonce to sign with. The wallet allocates that, so
  // the burn cannot replace a pending transaction this RPC has not seen.
  const nonce = await source.getTransactionCount({ address: quote.owner, blockTag: 'latest' })
  if (nonce === 0) await assertPaxosPathKey(wallet, quote.owner)
  // Quote and account must still match after the asynchronous reads and simulation.
  assertPaxosPathQuote(quote)
  await assertPaxosPathWallet(wallet, quote.owner, quote.source)
  await beforeSignature(nonce)
  // One wallet request, exactly: viem's sendTransaction repeats some failed requests under
  // another method, which a wallet can show as a second burn. Its network check stays.
  const current = await wallet.getChainId()
  if (current !== quote.source) throw new ChainMismatchError({ chain, currentChainId: current })
  return wallet.request(
    {
      method: 'eth_sendTransaction',
      params: [{ from: quote.owner, to: messenger, data, value: '0x0', chainId: numberToHex(quote.source) }],
    },
    { retryCount: 0 },
  )
}

// Paxos: pass the payload and both signatures unchanged; convert the amount and expiry, never alter them.
export function paxosPathClaimData(claim: PaxosPathClaim): Hex {
  return encodeFunctionData({
    abi: PAXOS_PATH_ABI,
    functionName: 'completeSend',
    args: [claim.payload, claim.witnessSignature, claim.attestorSignature, claim.mintAmount, BigInt(claim.expiresAt)],
  })
}

// Fallback when Paxos does not deliver. Anyone may submit the mint; funds go to
// the recipient fixed in the burn, and the full burned amount is minted.
export async function claimPaxosPath(
  wallet: WalletClient,
  transfer: PaxosPathTransfer,
  claim: PaxosPathClaim,
): Promise<Hex> {
  await assertPaxosPathWallet(wallet, transfer.owner, transfer.destination)
  const client = paxosPathClient(transfer.destination)
  const { chain, messenger } = paxosPathNetwork(transfer.destination)
  const mint = { address: messenger, abi: PAXOS_PATH_ABI } as const
  const [minted, paused, block] = await Promise.all([
    // Paxos: the API can still say SIGNED shortly after a mint. Check before any mint or retry.
    client.readContract({ ...mint, functionName: 'usedNonces', args: [claim.nonce] }),
    client.readContract({ ...mint, functionName: 'mintsPaused' }),
    client.getBlock(),
  ])
  if (minted) throw new Error('Paxos already delivered this transfer. The status will update shortly.')
  if (paused)
    throw new Error(`Paxos has paused deliveries to ${chain.name}. Try again before the authorization expires.`)
  if (BigInt(claim.expiresAt) <= block.timestamp) throw new Error('The Paxos mint authorization has expired')
  const data = appendOphisBaseBuilderCode(paxosPathClaimData(claim), transfer.destination)
  await assertPaxosPathGas(transfer.destination, transfer.owner, messenger, data)
  await assertPaxosPathWallet(wallet, transfer.owner, transfer.destination)
  return wallet.sendTransaction({ account: transfer.owner, chain, to: messenger, data, value: 0n })
}
