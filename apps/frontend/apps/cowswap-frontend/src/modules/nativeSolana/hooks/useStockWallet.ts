import { useAtomValue } from 'jotai'

import { OPHIS_SOLANA_CONFIG, solanaConnectionAtom } from 'entities/solana'

export function useStockWallet(): boolean {
  const connection = useAtomValue(solanaConnectionAtom)
  const signing = connection?.wallet.features?.['solana:signTransaction']
  return (
    OPHIS_SOLANA_CONFIG?.chain === 'solana:mainnet' &&
    !!signing?.supportedTransactionVersions?.includes(1) &&
    !!connection?.account.features.includes('solana:signTransaction')
  )
}
