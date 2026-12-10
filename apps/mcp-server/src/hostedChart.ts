import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { ChartQuery } from './ophis.js'

const ENDPOINT = 'https://mcp.api.coingecko.com/mcp'

// The provider exposes a sandboxed SDK. Only this fixed, read-only program is sent.
// The public MCP caller supplies chart parameters, never executable instructions.
function poolChartProgram({ network, token, timeframe, aggregate, limit }: ChartQuery): string {
  const args = JSON.stringify({ network, token: token.toLowerCase(), timeframe, aggregate: String(aggregate), limit })
  return `async function run(client) {
    const { network, token, timeframe, aggregate, limit } = ${args} as const;
    const pools = await client.onchain.networks.tokens.pools.get(token, { network, page: 1 });
    if (!Array.isArray(pools.data)) throw new Error("Missing pool data");
    if (pools.data.length === 0) return { pool: null };
    const pool = pools.data[0]?.attributes?.address;
    if (typeof pool !== "string" || !/^0x[0-9a-f]{40}$/i.test(pool)) throw new Error("Invalid pool address");
    const chart = await client.onchain.networks.pools.ohlcv.getTimeframe(timeframe, {
      network, pool_address: pool, token, currency: "usd", aggregate, limit
    });
    return { pool, chart };
  }`
}

export async function readHostedPoolChart(query: ChartQuery, fetchImpl: typeof fetch = fetch): Promise<{ pool: string | null; chart?: unknown }> {
  const deadline = AbortSignal.timeout(12_000)
  const client = new Client({ name: 'ophis-market-data', version: '1' })
  const transport = new StreamableHTTPClientTransport(new URL(ENDPOINT), {
    fetch: async (input, init) => {
      const url = input instanceof Request ? input.url : String(input)
      if (url !== ENDPOINT) throw new Error('get_token_chart: unexpected market data destination')
      const signal = init?.signal ? AbortSignal.any([deadline, init.signal]) : deadline
      const response = await fetchImpl(input, { ...init, redirect: 'manual', signal })
      if (response.status === 429) throw new Error('get_token_chart: market data provider rate limited the request (429); retry later')
      if (response.status >= 300 && response.status < 400) throw new Error('get_token_chart: unexpected market data redirect')
      return response
    },
  })
  try {
    await client.connect(transport, { signal: deadline })
    const reply = await client.callTool({
      name: 'execute',
      arguments: { code: poolChartProgram(query), intent: 'Read USD OHLCV for the requested token and pool' },
    }, undefined, { signal: deadline })
    if (reply.isError) throw new Error('get_token_chart: market data provider could not complete the chart request')
    const content = reply.content
    if (!Array.isArray(content) || content.length !== 1 || content[0]?.type !== 'text') {
      throw new Error('get_token_chart: unexpected market data response')
    }
    const result = JSON.parse(content[0].text).result
    if (!result || (result.pool !== null && typeof result.pool !== 'string')) {
      throw new Error('get_token_chart: missing market data result')
    }
    return result
  } finally {
    // A provider can expire the session before cleanup. Preserve the chart or its original error.
    await transport.terminateSession().catch(() => undefined)
    await client.close()
  }
}
