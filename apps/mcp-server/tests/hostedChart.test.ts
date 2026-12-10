import { describe, it, expect, vi } from 'vitest'
import { getTokenChart, type ChartQuery } from '../src/ophis.js'
import { readHostedPoolChart } from '../src/hostedChart.js'

const token = '0x4200000000000000000000000000000000000006'
const pool = '0xc1738d90e2e26c35784a0d3e3d8a9f795074bca4'
const params = { chainId: 10, token } as const
const query: ChartQuery = { network: 'optimism', token, timeframe: 'day', aggregate: 1, limit: 3 }

describe('hosted chart data', () => {
  it('uses the public CoinGecko session and returns USD candles for the requested token', async () => {
    const methods: string[] = []
    const remote = vi.fn<typeof fetch>(async (input, init) => {
      expect(String(input)).toBe('https://mcp.api.coingecko.com/mcp')
      expect(init?.redirect).toBe('manual')
      if (init?.method === 'GET') return new Response(null, { status: 405 })
      if (init?.method === 'DELETE') {
        methods.push('DELETE')
        return new Response(null, { status: 204 })
      }
      const m = JSON.parse(String(init?.body))
      methods.push(m.method)
      if (m.method === 'initialize') {
        return Response.json({ jsonrpc: '2.0', id: m.id, result: {
          protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'upstream', version: '1' },
        } }, { headers: { 'mcp-session-id': 'test-session' } })
      }
      expect(new Headers(init?.headers).get('mcp-session-id')).toBe('test-session')
      if (m.method === 'notifications/initialized') return new Response(null, { status: 202 })
      expect(m.method).toBe('tools/call')
      expect(m.params.name).toBe('execute')
      expect(m.params.arguments.code).toContain(JSON.stringify({ network: 'optimism', token, timeframe: 'day', aggregate: '1', limit: 3 }))
      expect(m.params.arguments.code).toContain('currency: "usd"')
      const chart = { meta: { quote: { address: token } }, data: { attributes: { ohlcv_list: [[100, 10, 12, 9, 11, 40]] } } }
      return Response.json({ jsonrpc: '2.0', id: m.id, result: {
        content: [{ type: 'text', text: JSON.stringify({ result: { pool, chart } }) }],
      } })
    })
    const result = await getTokenChart({ ...params, limit: 3 }, fetch, q => readHostedPoolChart(q, remote))
    expect(result.pool).toBe(pool)
    expect(result.candles).toEqual([{ t: 100, o: 10, h: 12, l: 9, c: 11, v: 40 }])
    expect(methods).toEqual(['initialize', 'notifications/initialized', 'tools/call', 'DELETE'])
  })

  it.each([
    [429, '30', 'retry after 30 seconds'],
    [429, 'invalid', 'retry later'],
    [429, undefined, 'retry later'],
    [302, undefined, 'unexpected market data redirect'],
  ] as const)('handles HTTP %s with Retry-After %s', async (status, delay, message) => {
    const headers = new Headers()
    if (delay) headers.set('retry-after', delay)
    const remote = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status, headers }))
    await expect(readHostedPoolChart(query, remote)).rejects.toThrow(message)
    expect(remote).toHaveBeenCalledTimes(1)
  })

  it('rejects invalid pools and mismatched market data, and accepts an empty pool list', async () => {
    await expect(getTokenChart(params, fetch, async () => ({ pool: 'unknown' }))).rejects.toThrow('invalid pool')
    await expect(getTokenChart(params, fetch, async () => ({ pool, chart: { meta: { base: { address: pool } } } })))
      .rejects.toThrow('different or unidentified token')
    await expect(getTokenChart(params, fetch, async () => ({ pool: null }))).resolves.toMatchObject({ pool: null, candles: [] })
  })
})
