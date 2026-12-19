import { useStore } from 'jotai'

import { useSetupTradeAmountsFromUrl } from 'modules/trade'

import { swapRawStateAtom } from '../state/swapRawStateAtom'

export function SetupSwapAmountsFromUrlUpdater(): null {
  const store = useStore()
  useSetupTradeAmountsFromUrl({
    // URL cleanup can render before React sees the amount already written to the swap atom.
    hasStoredAmount: () => {
      const current = store.get(swapRawStateAtom)
      return !!(current.inputCurrencyAmount || current.outputCurrencyAmount)
    },
  })

  return null
}
