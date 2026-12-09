import { atomWithStorage } from 'jotai/utils'

export const proSwapViewAtom = atomWithStorage('ophis:pro-swap-view', false, undefined, { getOnInit: true })
