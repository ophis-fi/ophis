import { useContext } from 'react'

import { OtcEscrowContext } from './OtcEscrowContext'

import type { OtcManifest } from './otc.types'

export const useOtcEscrow = (): OtcManifest => useContext(OtcEscrowContext)
