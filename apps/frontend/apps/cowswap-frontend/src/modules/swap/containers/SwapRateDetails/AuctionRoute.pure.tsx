import { ReactNode, useId } from 'react'

import BALANCER from '@cowprotocol/assets/images/logo-balancer.svg'
import { Currency } from '@cowprotocol/currency'
import { TokenLogo } from '@cowprotocol/tokens'

import { Trans } from '@lingui/react/macro'

interface RouteNode {
  label: string
  image?: string
}
const venues: RouteNode[] = [
  { label: 'Uniswap', image: '/logos/uniswap.svg' },
  { label: 'Curve', image: '/logos/route-curve.png' },
  { label: 'Balancer', image: BALANCER },
]
const ys = [26, 62, 98]

function Node({ x, y, node }: { x: number; y: number; node: RouteNode }): ReactNode {
  return (
    <g>
      <title>{node.label}</title>
      <circle cx={x} cy={y} r={10} className="node" />
      <text x={x} y={y + 2.5} className="initial">
        {node.label.slice(0, 2)}
      </text>
      {node.image && <image x={x - 10} y={y - 10} width="20" height="20" href={node.image} />}
      <text x={x} y={y + 18}>
        {node.label.length > 13 ? node.label.slice(0, 12) + '…' : node.label}
      </text>
    </g>
  )
}

export function AuctionRoute({
  sell,
  buy,
  solvers,
}: {
  sell: Currency
  buy: Currency
  solvers: RouteNode[]
}): ReactNode {
  const id = useId()
  const paths = ys.map((y) => `M20 62 C63 62 61 ${y} 104 ${y} H190 C233 ${y} 233 62 276 62`)
  const lanes = [1, 42161].includes(sell.chainId)
    ? venues
    : [{ label: 'AMM' }, { label: 'Order book' }, { label: 'RFQ' }]
  return (
    <svg
      className="auction-route"
      viewBox="0 0 360 124"
      role="img"
      aria-label={`Example batch auction paths from ${sell.symbol} to ${buy.symbol}`}
    >
      <title>Illustrative paths through liquidity venues and solvers. Execution is determined at settlement.</title>
      {[...paths, 'M276 62 H340'].map((d, i) => (
        <g key={d}>
          <path id={id + i} d={d} className="route-line" />
          <circle r="2" className="particle">
            <animateMotion dur={i === 3 ? '1.4s' : '2.8s'} begin={i * 0.5 + 's'} repeatCount="indefinite">
              <mpath href={'#' + id + i} />
            </animateMotion>
          </circle>
        </g>
      ))}
      <text x="104" y="6">
        <Trans>DEX liquidity</Trans>
      </text>
      <text x="190" y="6">
        <Trans>Solvers</Trans>
      </text>
      {lanes.map((node, i) => (
        <Node key={node.label} x={104} y={ys[i]} node={node} />
      ))}
      {ys.map((y, i) => (
        <Node key={y} x={190} y={y} node={solvers[i] || { label: 'Solver' }} />
      ))}
      <circle cx="276" cy="62" r="18" fill="#fbe1d1" />
      <image href="/ophis-icon-mono-dark.svg" x="265" y="51" width="22" height="22" />
      <text x="276" y="92">
        <Trans>Batch auction</Trans>
      </text>
      {[sell, buy].map((token, i) => (
        <foreignObject key={i} x={i === 0 ? 7 : 327} y={49} width="26" height="26">
          <TokenLogo token={token} size={26} hideNetworkBadge />
        </foreignObject>
      ))}
    </svg>
  )
}
