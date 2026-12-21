import type { Client } from '@satora/swap'

// Only price and creation requests need attribution. Recovery, signing and tracking stay independent.
export async function buildBitcoinClient(builder: ReturnType<typeof Client.builder>): Promise<Client> {
  // A marker makes the SDK include the server-resolved fee in local and CCTP preflight quotes.
  const client = await builder.withReferralCode('ophis').build()
  client.api.use({
    async onRequest({ request, schemaPath }) {
      if (
        !/^\/(?:referral-fee|quote|swap\/(?:evm\/(?:bitcoin|lightning)|(?:bitcoin|lightning)\/evm))$/.test(schemaPath)
      )
        return
      const url = new URL(request.url)
      url.searchParams.delete('ref')
      return new Request(new URL('/api/bitcoin' + schemaPath + url.search, window.location.origin), {
        method: request.method,
        headers: request.headers,
        body: request.method === 'POST' ? await request.text() : undefined,
        signal: request.signal,
        credentials: 'omit',
        redirect: 'error',
      })
    },
  })
  return client
}
