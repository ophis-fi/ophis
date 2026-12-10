import { readQuoteRoute } from './quoteRoute.utils'

const sell = '0x' + '1'.repeat(40)
const buy = '0x' + '2'.repeat(40)
const nodes = [
  { id: 'in', label: 'WETH', column: 0, kind: 'token', address: sell },
  { id: 'solver', label: 'External solver', column: 1, kind: 'solver' },
  { id: 'out', label: 'USDC', column: 3, kind: 'token', address: buy },
]
const links = [
  { from: 'in', to: 'solver', kind: 'route' },
  { from: 'solver', to: 'out', kind: 'route' },
]
const pathViz = { schemaVersion: 1, nodes, links }

it('only uses a graph published for the displayed token addresses and direction', () => {
  expect(readQuoteRoute({ pathViz }, sell, buy)).toEqual(pathViz)
  expect(readQuoteRoute({ pathViz }, buy, sell)).toBeUndefined()
  expect(readQuoteRoute({ id: 42 }, sell, buy)).toBeUndefined()
})
it('rejects links with missing endpoints and duplicate nodes', () => {
  expect(
    readQuoteRoute({ pathViz: { ...pathViz, links: [{ from: 'in', to: 'missing', kind: 'route' }] } }, sell, buy),
  ).toBeUndefined()
  expect(readQuoteRoute({ pathViz: { ...pathViz, nodes: [...nodes, nodes[0]] } }, sell, buy)).toBeUndefined()
})
