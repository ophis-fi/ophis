import { areAddressesEqual } from '@cowprotocol/cow-sdk'

import { PERMIT2_ADDRESS, TOKEN_MESSENGER_V2, type EvmSigner, type StoredSwap } from '@satora/swap'
import {
  type Address,
  decodeFunctionData,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  type Hex,
  isAddress,
  isHex,
  publicActions,
  padHex,
  parseAbi,
  type WalletClient,
} from 'viem'
import { z } from 'zod'

import type { Stablecoin } from './bitcoinRates.service'

function hex(value: string): Hex {
  if (!isHex(value) || value.length % 2) throw Error('Invalid transaction data')
  return value
}

export async function assertWallet(wallet: WalletClient, owner: string, chainId: number): Promise<void> {
  const [chain, accounts] = await Promise.all([wallet.getChainId(), wallet.getAddresses()])
  if (chain !== chainId || !accounts[0] || !areAddressesEqual(getAddress(accounts[0]), getAddress(owner)))
    throw Error('Reconnect the original wallet and network')
}

export function cappedApproval(data: Hex, spender: Address, amount: bigint): Hex {
  const call = decodeFunctionData({ abi: erc20Abi, data })
  if (
    call.functionName !== 'approve' ||
    !areAddressesEqual(getAddress(call.args[0]), getAddress(spender)) ||
    amount <= 0n
  )
    throw Error('Unexpected token approval')
  return encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [spender, amount] })
}

interface WalletTerms {
  coin: Stablecoin
  owner: string
  amount: bigint
  order: StoredSwap
  refund: boolean
  onSent(hash: string): Promise<void>
  onReverted(hash: string): Promise<void>
}

const permit = z.object({ spender: z.string(), permitted: z.object({ token: z.string(), amount: z.bigint() }) })
const burnAbi = parseAbi(['function depositForBurn(uint256,uint32,bytes32,address,bytes32,uint256,uint32)'])
function checkBurn(data: Hex, terms: WalletTerms): void {
  if (terms.order.cctpBurnTxid) throw Error('CCTP already submitted')
  const { args } = decodeFunctionData({ abi: burnAbi, data })
  const depositor = terms.order.evmFundingTerms?.depositor
  if (!depositor) throw Error('Missing depositor')
  const recipient = padHex(hex(getAddress(depositor))).toLowerCase()
  if (
    args[0] !== terms.amount ||
    args[1] !== 3 ||
    args[2] !== recipient ||
    args[4] !== recipient ||
    !areAddressesEqual(args[3], getAddress(terms.coin.tokenId))
  )
    throw Error('Unexpected burn')
}
function checkPermit(primaryType: string, message: unknown, coordinator: string, terms: WalletTerms): void {
  const { spender, permitted } = permit.parse(message)
  if (
    primaryType !== 'PermitWitnessTransferFrom' ||
    !areAddressesEqual(getAddress(spender), getAddress(coordinator)) ||
    !areAddressesEqual(getAddress(permitted.token), getAddress(terms.coin.tokenId)) ||
    permitted.amount !== terms.amount
  )
    throw Error('Unexpected permit')
}

export function bitcoinSigner(wallet: WalletClient, terms: WalletTerms): EvmSigner {
  const { coin, owner, amount, order, refund, onSent } = terms
  const account = getAddress(owner)
  const chainId = Number(coin.chain)
  const client = wallet.extend(publicActions)
  const check = (): Promise<void> => assertWallet(wallet, account, chainId)
  const pins = order.evmFundingTerms
  if (!pins || !isAddress(pins.coordinator) || !isAddress(pins.htlcAddress)) throw Error('Missing funding terms')
  const inbound = coin.bridge === 'CCTP'
  const targetContract = refund ? pins.htlcAddress : inbound ? TOKEN_MESSENGER_V2 : pins.coordinator
  const spender = getAddress(inbound ? TOKEN_MESSENGER_V2 : PERMIT2_ADDRESS)
  return {
    address: account,
    chainId,
    async signTypedData({ domain, types, primaryType, message }) {
      await check()
      if (!domain.verifyingContract || Number(domain.chainId) !== pins.chainId)
        throw Error('Unexpected signing network')
      const contract = getAddress(domain.verifyingContract)
      if (!refund) checkPermit(primaryType, message, pins.coordinator, terms)
      if (!refund && !areAddressesEqual(contract, getAddress(PERMIT2_ADDRESS))) throw Error('Unexpected permission')
      const refundContracts = [pins.htlcAddress, pins.coordinator]
      if (refund && !refundContracts.some((address) => areAddressesEqual(contract, address)))
        throw Error('Unexpected refund contract')
      return wallet.signTypedData({
        account,
        domain: { ...domain, verifyingContract: contract },
        types,
        primaryType,
        message,
      })
    },
    async sendTransaction(tx) {
      await check()
      if (tx.value) throw Error('Unexpected native payment')
      const to = getAddress(tx.to)
      const approval = !refund && areAddressesEqual(to, getAddress(coin.tokenId))
      if (!approval && !areAddressesEqual(to, getAddress(targetContract)))
        throw Error('Unexpected transaction contract')
      const data = approval ? cappedApproval(hex(tx.data), spender, amount) : hex(tx.data)
      if (inbound && !approval) checkBurn(data, terms)
      const hash = await wallet.sendTransaction({ account, chain: null, chainId, to, data, gas: tx.gas })
      if (!approval) await onSent(hash)
      return hash
    },
    async waitForReceipt(hash) {
      await check()
      const receipt = await client.waitForTransactionReceipt({ hash: hex(hash) })
      if (receipt.status === 'reverted' && receipt.transactionHash.toLowerCase() === hash.toLowerCase())
        await terms.onReverted(hash)
      return receipt
    },
    async getTransaction(hash) {
      await check()
      return client.getTransaction({ hash: hex(hash) })
    },
    async call(tx) {
      await check()
      return (
        (
          await client.call({
            to: getAddress(tx.to),
            data: hex(tx.data),
            account: tx.from ? getAddress(tx.from) : account,
            blockNumber: tx.blockNumber,
          })
        ).data ?? '0x'
      )
    },
    async getCode(address) {
      await check()
      return (await client.getCode({ address: getAddress(address) })) ?? '0x'
    },
    async getBalance(address) {
      await check()
      return client.getBalance({ address: getAddress(address) })
    },
  }
}
