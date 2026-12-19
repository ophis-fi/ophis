import { useSetAtom } from 'jotai'
import { useEffect } from 'react'

import { waitSelectionAtom } from 'common/state/waitSelectionAtom'
import { WaitMode } from 'common/utils/isWaitAndSave'

import { useWaitAndSave } from './useWaitAndSave'

export function useWaitAndSaveUpdater(): WaitMode | undefined {
  const { enabled, mode } = useWaitAndSave()
  const reset = useSetAtom(waitSelectionAtom)
  useEffect(() => {
    if (!enabled) reset(null)
  }, [enabled, reset])
  useEffect(() => () => reset(null), [reset])
  return enabled ? mode : undefined
}
