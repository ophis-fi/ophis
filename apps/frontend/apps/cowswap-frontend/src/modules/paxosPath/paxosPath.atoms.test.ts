import { createStore } from 'jotai'

import { PAXOS_PATH_STORAGE_KEY, paxosPathStorage, paxosPathTransferAtom } from './paxosPath.atoms'

const damaged = '{"asset":"USDG",'
const fromAnotherTab = (newValue: string): void => {
  localStorage.setItem(PAXOS_PATH_STORAGE_KEY, newValue)
  window.dispatchEvent(
    new StorageEvent('storage', { key: PAXOS_PATH_STORAGE_KEY, newValue, storageArea: localStorage }),
  )
}

beforeEach(() => localStorage.clear())

it('reads a damaged record as an occupied journal, also when it arrives from another tab', () => {
  const store = createStore()
  const unsubscribe = store.sub(paxosPathTransferAtom, () => undefined)
  expect(store.get(paxosPathTransferAtom)).toBeNull()
  fromAnotherTab(damaged)
  // Read as "no transfer", it would let a second burn overwrite the only recovery data.
  expect(store.get(paxosPathTransferAtom)).toBe(damaged)
  expect(paxosPathStorage.getItem(PAXOS_PATH_STORAGE_KEY, null)).toBe(damaged)
  fromAnotherTab('{"sourceNonce":7}')
  expect(store.get(paxosPathTransferAtom)).toEqual({ sourceNonce: 7 })
  unsubscribe()
})

it('reads a missing record, or storage that cannot be read, as no transfer', () => {
  expect(paxosPathStorage.getItem(PAXOS_PATH_STORAGE_KEY, null)).toBeNull()
  const blocked = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('The operation is insecure.')
  })
  expect(paxosPathStorage.getItem(PAXOS_PATH_STORAGE_KEY, null)).toBeNull()
  blocked.mockRestore()
})
