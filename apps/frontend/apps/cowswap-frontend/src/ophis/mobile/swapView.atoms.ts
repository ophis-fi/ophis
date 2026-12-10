import { atom } from 'jotai'
import { atomWithStorage } from 'jotai/utils'

export const proSwapViewAtom = atomWithStorage('ophisProSwapView:v0', false, undefined, { getOnInit: true })

export const headerNetworkHostAtom = atom<HTMLDivElement | null>(null)
