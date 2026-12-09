import { atomWithQuery } from 'jotai-tanstack-query'

import { fetchWalletTransfers } from '../services/walletTransfers.service'

export function walletTransfersQueryAtom(address: string, cursor: string | null) {
  return atomWithQuery(() => ({
    queryKey: ['solanaWalletTransfers', address, cursor],
    queryFn: ({ signal }) => fetchWalletTransfers(address, cursor, signal),
    staleTime: 60_000,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  }))
}
