import type { JsonRpcProvider } from '@ethersproject/providers'

import { custom, type CustomTransport } from 'viem'

export function ethereumTransport(provider: Pick<JsonRpcProvider, 'send'>): CustomTransport {
  return custom(
    {
      async request({ method, params }: { method: string; params?: unknown[] }) {
        try {
          return await provider.send(method, params ?? [])
        } catch (error) {
          // Viem needs the original JSON-RPC code and data to decode contract reverts.
          const wrapped = error as { code?: string; error?: { code?: number } } | undefined
          if (wrapped?.code === 'SERVER_ERROR' && typeof wrapped.error?.code === 'number') throw wrapped.error
          throw error
        }
      },
    },
    // The provider retries selected reads once. Extra retries on estimates and fee queries amplify throttling.
    { retryCount: 0 },
  )
}
