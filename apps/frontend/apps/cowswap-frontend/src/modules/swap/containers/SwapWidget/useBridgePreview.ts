import { useAtomValue } from 'jotai'
import { useMemo } from 'react'

import { useDebounce } from '@cowprotocol/common-hooks'
import { CurrencyAmount, type Currency } from '@cowprotocol/currency'

import { atomWithQuery } from 'jotai-tanstack-query'
import { formatUnits } from 'viem'

import { usdcForwardFee, type BridgeSelection, type useCctpSwapRoute } from 'modules/cctp'
import { type useTenetRoute } from 'modules/tenet'

interface Preview {
  received: bigint
  fee: string
}

function usesCircle(cctp: ReturnType<typeof useCctpSwapRoute>): boolean {
  return cctp.active && cctp.asset === 'USDC' && !cctp.flow.transfer && !cctp.outbound
}

function tenetPreview(tenet: ReturnType<typeof useTenetRoute>): typeof tenet.preview | undefined {
  return tenet.active && tenet.pair && !tenet.saved ? tenet.preview : undefined
}

export function useBridgePreview(
  selection: BridgeSelection,
  tenet: ReturnType<typeof useTenetRoute>,
  cctp: ReturnType<typeof useCctpSwapRoute>,
  route: { output: CurrencyAmount<Currency> | null } | undefined,
): { output: CurrencyAmount<Currency> | null; fee?: string; failed: boolean; loading: boolean } {
  const { input, output, amount } = selection
  const source = input?.chainId
  const destination = output?.chainId
  const raw = amount?.quotient.toString()
  const circle = usesCircle(cctp)
  const preview = tenetPreview(tenet)
  const key = preview ? tenet.previewKey : circle ? JSON.stringify([source, destination, raw]) : ''
  const settled = useDebounce(key, 350)
  const enabled = !!key && !!amount?.greaterThan(0)
  const query = useMemo(
    () =>
      atomWithQuery<Preview>(() => ({
        queryKey: ['walletBridgePreview', key],
        enabled: enabled && key === settled,
        retry: 1,
        refetchInterval: 30000,
        staleTime: 15000,
        queryFn: async () => {
          if (preview) return preview()
          if (!raw || !source || !destination) throw new Error('Missing USDC route')
          const fee = await usdcForwardFee(source, destination, BigInt(raw))
          return { received: BigInt(raw) - fee, fee: `${formatUnits(fee, 6)} USDC` }
        },
      })),
    [key, enabled, settled, source, destination, raw, preview],
  )
  const { data, error, isPending } = useAtomValue(query)
  const reviewed = route?.output
  return useMemo(() => {
    const result = enabled && !error && settled === key ? data : undefined
    return {
      output: reviewed ?? (result && output ? CurrencyAmount.fromRawAmount(output, result.received.toString()) : null),
      fee: result?.fee,
      failed: Boolean(error),
      loading: enabled && (isPending || settled !== key),
    }
  }, [enabled, error, settled, key, data, output, isPending, reviewed])
}
