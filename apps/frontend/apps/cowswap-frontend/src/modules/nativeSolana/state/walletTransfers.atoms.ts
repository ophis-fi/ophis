import type { Atom } from 'jotai'
import { atomWithQuery, type AtomWithQueryResult } from 'jotai-tanstack-query'

import { fetchWalletTransfers, type WalletTransferPage } from '../services/walletTransfers.service'

export function walletTransfersQueryAtom(
  address: string,
  cursor: string | null,
): Atom<AtomWithQueryResult<WalletTransferPage, Error>> {
  return atomWithQuery(() => ({
    queryKey: ['solanaWalletTransfers', address, cursor],
    queryFn: ({ signal }) => fetchWalletTransfers(address, cursor, signal),
    staleTime: 60_000,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  }))
}
