import { ReactNode, useId } from 'react'

import { Currency } from '@cowprotocol/currency'
import { TokenLogo } from '@cowprotocol/tokens'

import type { RouteGraph } from './quoteRoute.utils'

export function AuctionRoute({ sell, buy, graph }: { sell: Currency; buy: Currency; graph: RouteGraph }): ReactNode {
  const id = useId()
  const columns = [0, 1, 2, 3].map((column) => graph.nodes.filter((node) => node.column === column))
  const nodes = columns.flatMap((column, i) =>
    column.map((node, row) => ({
      ...node,
      x: 25 + i * 103,
      y: ((row + 1) * 114) / (column.length + 1),
    })),
  )
  const positions = new Map(nodes.map((n) => [n.id, n]))
  return (
    <svg
      className="auction-route"
      viewBox="0 0 360 130"
      role="img"
      aria-label={`Quoted route from ${sell.symbol} to ${buy.symbol}`}
    >
      {graph.links.map((link, index) => {
        const from = positions.get(link.from),
          to = positions.get(link.to)
        if (!from || !to) return null
        const mid = (from.x + to.x) / 2
        return (
          <g key={index}>
            <path
              id={id + index}
              className="route-line"
              strokeDasharray={link.kind === 'bid' ? '3 3' : undefined}
              d={`M${from.x} ${from.y} C${mid} ${from.y} ${mid} ${to.y} ${to.x} ${to.y}`}
            />
            {link.kind !== 'bid' && (
              <circle r="2" className="particle">
                <animateMotion dur="2.8s" repeatCount="indefinite">
                  <mpath href={'#' + id + index} />
                </animateMotion>
              </circle>
            )}
          </g>
        )
      })}
      {nodes.map((node) => (
        <g key={node.id}>
          <title>{node.label}</title>
          {node.id === 'in' || node.id === 'out' ? (
            <foreignObject x={node.x - 12} y={node.y - 12} width="24" height="24">
              <TokenLogo token={node.id === 'in' ? sell : buy} size={24} hideNetworkBadge />
            </foreignObject>
          ) : (
            <circle cx={node.x} cy={node.y} r="5" className="node" stroke="currentColor" />
          )}
          <text x={node.x} y={node.y + 20}>
            {node.label}
          </text>
        </g>
      ))}
    </svg>
  )
}
