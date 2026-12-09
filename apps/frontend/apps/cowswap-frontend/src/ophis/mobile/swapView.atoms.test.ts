import { createStore } from 'jotai'

import { proSwapViewAtom } from './swapView.atoms'

describe('trading view preference', () => {
  const key = 'ophis:pro-swap-view'

  afterEach(() => localStorage.removeItem(key))

  it('starts in Lite and persists switching to Pro and back', () => {
    const store = createStore()
    expect(store.get(proSwapViewAtom)).toBe(false)
    store.set(proSwapViewAtom, true)
    expect(store.get(proSwapViewAtom)).toBe(true)
    expect(localStorage.getItem(key)).toBe('true')
    store.set(proSwapViewAtom, false)
    expect(store.get(proSwapViewAtom)).toBe(false)
    expect(localStorage.getItem(key)).toBe('false')
  })

  it('restores Pro on first read after a reload', () => {
    localStorage.setItem(key, 'true')
    jest.isolateModules(() => {
      const { createStore } = jest.requireActual<typeof import('jotai')>('jotai')
      const { proSwapViewAtom } = jest.requireActual<typeof import('./swapView.atoms')>('./swapView.atoms')
      expect(createStore().get(proSwapViewAtom)).toBe(true)
    })
  })
})
