import { atom } from 'jotai'

import { CowSwapWidgetAppParams, TradeType } from '@cowprotocol/widget-lib'

function getInitialHooksEnabled(): boolean {
  if (typeof window === 'undefined') return false
  const hashSearch = window.location.hash.split('?')[1]

  if (!hashSearch) return false

  return new URLSearchParams(hashSearch).get('hooksEnabled') === 'true'
}

export const injectedWidgetHooksEnabledAtom = atom(getInitialHooksEnabled())

export type WidgetParamsErrors = Partial<{ [key in keyof CowSwapWidgetAppParams]: string[] | undefined }>

export const injectedWidgetParamsAtom = atom<{ params: Partial<CowSwapWidgetAppParams>; errors: WidgetParamsErrors }>({
  params: {},
  errors: {},
})

// Direct transfers have no order price impact or order approval hooks. Respect hosts requiring either.
export const widgetDirectRoutesAtom = atom((get) => {
  const { params, errors } = get(injectedWidgetParamsAtom)
  const { disableTrade, enabledTradeTypes } = params
  return (
    !Object.keys(errors).length &&
    !params.disableCrossChainSwap &&
    (!enabledTradeTypes || enabledTradeTypes.includes(TradeType.SWAP)) &&
    !get(injectedWidgetHooksEnabledAtom) &&
    !disableTrade?.whenPriceImpactIsUnknown &&
    disableTrade?.whenPriceImpactIsHigherThan === undefined
  )
})
