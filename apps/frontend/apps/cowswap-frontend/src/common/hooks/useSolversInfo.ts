import { useAtomValue } from 'jotai'
import { useMemo } from 'react'

import { SolverInfo, solversInfoAtom } from '@cowprotocol/core'
import { SupportedChainId } from '@cowprotocol/cow-sdk'

import { solverRegistryEnvironment } from 'cowSdk'
import {
  getOphisSolversForChain,
  ophisSolverPublicDescription,
  ophisSolverPublicLabel,
  OphisStaticSolverInfo,
} from 'ophis/solvers'

export function useSolversInfo(chainId: SupportedChainId): Record<string, SolverInfo> {
  const allSolversInfo = useAtomValue(solversInfoAtom)

  return useMemo(() => {
    const envToFilter = solverRegistryEnvironment(chainId)

    const cmsSolvers = allSolversInfo.reduce<Record<string, SolverInfo>>((acc, info) => {
      if (
        info.solverNetworks.some(
          ({ env: solverEnv, chainId: solverChainId }) => solverEnv === envToFilter && solverChainId === chainId,
        )
      ) {
        acc[info.solverId.toLowerCase()] = info
      }

      return acc
    }, {})

    // Ophis: sovereign chains (self-hosted orderbook) are unknown to the CoW
    // CMS, so backfill from the static registry. The CMS wins on collision;
    // registry entries only fill the gaps.
    if (envToFilter !== 'prod') return cmsSolvers
    return getOphisSolversForChain(chainId).reduce<Record<string, SolverInfo>>((acc, staticInfo) => {
      const key = staticInfo.solverId.toLowerCase()

      if (!acc[key]) {
        acc[key] = staticSolverToSolverInfo(staticInfo)
      }

      return acc
    }, cmsSolvers)
  }, [chainId, allSolversInfo])
}

function staticSolverToSolverInfo(staticInfo: OphisStaticSolverInfo): SolverInfo {
  return {
    solverId: staticInfo.solverId,
    displayName: ophisSolverPublicLabel(staticInfo.solverId),
    description: ophisSolverPublicDescription(staticInfo.solverId),
    solverNetworks: staticInfo.chainIds.map((id) => ({ chainId: id as SupportedChainId, env: 'prod' })),
  }
}
