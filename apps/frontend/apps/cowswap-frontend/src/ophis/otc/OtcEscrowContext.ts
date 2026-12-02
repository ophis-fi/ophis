import { createContext, useContext } from 'react'

import { OPHIS_ETHEREUM_OTC_MANIFEST } from './otc.const'

import type { OtcManifest } from './otc.types'

export const OtcEscrowContext = createContext(OPHIS_ETHEREUM_OTC_MANIFEST)
export const useOtcEscrow = (): OtcManifest => useContext(OtcEscrowContext)
