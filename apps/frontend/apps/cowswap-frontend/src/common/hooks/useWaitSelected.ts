import { useAtomValue } from 'jotai'

import { waitSelectionAtom } from 'common/state/waitSelectionAtom'

export function useWaitSelected(): boolean {
  return !!useAtomValue(waitSelectionAtom)
}
