import { useState, type ReactNode } from 'react'

import { useIsBridgingEnabled } from '@cowprotocol/common-hooks'
import { isIframe, isInjectedWidget } from '@cowprotocol/common-utils'
import { AdditionalTargetChainId, areAddressesEqual } from '@cowprotocol/cow-sdk'
import { type Currency } from '@cowprotocol/currency'

import { TENET_ENABLED } from 'common/constants/featureFlags'
import { SOLANA_USDT_MINT } from 'common/constants/solanaUsdt.const'

import * as styledEl from './SolanaUsdtBridge.styled'
import { TENET_NETWORKS } from './tenet.const'

// Only slugs verified on the official transfer page, in both directions.
// Legacy Mesh has different fees and contracts from the direct EVM transfer.
const slugs: Partial<Record<number, string>> = {
  1: 'ethereum',
  42161: 'arbitrum',
  137: 'polygon',
  10: 'optimism',
  57073: 'ink',
  9745: 'plasma',
}

const networks = TENET_NETWORKS.flatMap((network) => {
  const slug = slugs[network.chainId]
  return slug && 'USDT0' in network
    ? [{ slug, id: network.chainId, name: network.chain.name, token: network.USDT0.token }]
    : []
})

interface SolanaPair {
  input: Currency | null | undefined
  output: Currency | null | undefined
}

interface MeshRoute {
  network: (typeof networks)[number]
  fromSolana: boolean
}

function routeFor({ input, output }: SolanaPair): MeshRoute | undefined {
  if (!input?.isToken || !output?.isToken || input.decimals !== 6 || output.decimals !== 6) return
  const fromSolana = input.chainId === AdditionalTargetChainId.SOLANA
  const [solana, evm] = fromSolana ? [input, output] : [output, input]
  if (solana.chainId !== AdditionalTargetChainId.SOLANA || solana.address !== SOLANA_USDT_MINT) return
  const network = networks.find((item) => item.id === evm.chainId && areAddressesEqual(item.token, evm.address))
  return network && { network, fromSolana }
}

function TransferLink({ network, fromSolana }: MeshRoute): ReactNode {
  const source = fromSolana ? 'solana' : network.slug
  const destination = fromSolana ? network.slug : 'solana'
  const asset = network.id === 1 ? 'USDT' : 'USDT0'
  const evm = asset + ' on ' + network.name
  return (
    <>
      <strong>{fromSolana ? 'USDT on Solana to ' + evm : evm + ' to USDT on Solana'}</strong>
      <p>Only the route is preselected. Enter the amount, check the recipient and fees, and sign on tenet.network.</p>
      <a
        href={'https://tenet.network/transfer?source=' + source + '&destination=' + destination + '&token=usdt0'}
        target="_blank"
        rel="noopener noreferrer"
        referrerPolicy="no-referrer"
      >
        Open TENET in a new tab ↗
      </a>
    </>
  )
}

function NetworkPicker(): ReactNode {
  const [chain, setChain] = useState('arbitrum')
  const [fromSolana, setFromSolana] = useState(true)
  const network = networks.find(({ slug }) => slug === chain)
  return (
    <>
      <styledEl.Networks>
        <label>
          Direction
          <select value={fromSolana ? 'from' : 'to'} onChange={(event) => setFromSolana(event.target.value === 'from')}>
            <option value="from">From Solana</option>
            <option value="to">To Solana</option>
          </select>
        </label>
        <label>
          Other network
          <select value={chain} onChange={(event) => setChain(event.target.value)}>
            {networks.map(({ slug, name }) => (
              <option value={slug} key={slug}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </styledEl.Networks>
      {network && <TransferLink network={network} fromSolana={fromSolana} />}
    </>
  )
}

export function SolanaUsdtBridge(props: SolanaPair | { picker: true }): ReactNode {
  const enabled = useIsBridgingEnabled()
  if (!TENET_ENABLED || isIframe() || isInjectedWidget()) return null
  // The standalone Solana form has no EVM trade state to enable the bridge providers.
  if (!enabled && !('picker' in props)) return null
  const route = 'picker' in props ? undefined : routeFor(props)
  if (!route && !('picker' in props)) return null
  return (
    <styledEl.Bridge>
      <summary>Bridge USDT with TENET</summary>
      {route ? <TransferLink {...route} /> : <NetworkPicker />}
    </styledEl.Bridge>
  )
}
