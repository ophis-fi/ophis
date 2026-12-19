import { useAtomValue } from 'jotai'

import { waitSelectionAtom } from 'common/state/waitSelection.atoms'

export function useWaitSelected(): boolean {
  return !!useAtomValue(waitSelectionAtom)
}
