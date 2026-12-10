import { areAddressesEqual } from '@cowprotocol/cow-sdk'

import { z } from 'zod'

const routeNode = z.object({
  id: z.string().min(1).max(128),
  label: z.string().min(1).max(128),
  column: z.number().int().min(0).max(3),
  kind: z.enum(['token', 'solver', 'venue', 'overflow']),
  address: z.string().optional(),
})
const schema = z.object({
  schemaVersion: z.literal(1),
  nodes: z.array(routeNode).min(2).max(40),
  links: z
    .array(z.object({ from: z.string(), to: z.string(), kind: z.enum(['route', 'matched', 'bid']) }))
    .min(1)
    .max(100),
})
export type RouteGraph = z.infer<typeof schema>
export function readQuoteRoute(response: unknown, sell: string, buy: string): RouteGraph | undefined {
  const read = z.object({ pathViz: schema }).safeParse(response)
  if (!read.success) return undefined
  const graph = read.data.pathViz
  const ids = new Set(graph.nodes.map((node) => node.id))
  const endpoint = (id: string, address: string): boolean =>
    graph.nodes.some((n) => n.kind === 'token' && n.id === id && areAddressesEqual(n.address, address))
  if (ids.size !== graph.nodes.length || !endpoint('in', sell) || !endpoint('out', buy)) return undefined
  return graph.links.every((link) => ids.has(link.from) && ids.has(link.to)) ? graph : undefined
}
