import { isAddress } from '@cowprotocol/common-utils'
import { SolverInfo } from '@cowprotocol/core'
import { areAddressesEqual } from '@cowprotocol/cow-sdk'

import { I18n } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import {
  getOphisSolversForChain,
  ophisSolverPublicDescription,
  ophisSolverPublicLabel,
  ophisSolverRouteLabel,
} from 'ophis/solvers'

import { ApiSolverCompetition, SolverCompetition } from 'common/types/soverCompetition'

/**
 * Merges solverCompetition data returned by the orderbook /status endpoint with
 * solver info fetched from CMS
 *
 * @param solverCompetition
 * @param solversInfo
 * @param chainId
 * @param _ Current locale translator
 */
export function mergeSolverData(
  solverCompetition: ApiSolverCompetition,
  solversInfo: Record<string, SolverInfo>,
  chainId: number,
  _: I18n['_'],
  environment: 'prod' | 'staging' | null = 'prod',
): SolverCompetition {
  // Backend has the prefix `-solve` on some solvers. We should discard that for now.
  // In the future this prefix will be removed.
  const solverId = solverCompetition.solver.replace(/-solve$/, '')
  const matches = isAddress(solverId)
    ? Object.values(solversInfo).filter(({ solverNetworks }) =>
        solverNetworks.some(
          ({ address, chainId: solverChainId, env }) =>
            solverChainId === chainId && env === environment && areAddressesEqual(address, solverId),
        ),
      )
    : [solversInfo[solverId.toLowerCase()]]
  // Do not assign a team when deployment metadata is ambiguous.
  const solverInfo = matches.length === 1 ? matches[0] : undefined
  const isOphisSolver =
    environment === 'prod' &&
    getOphisSolversForChain(chainId).some((registeredSolver) => registeredSolver.solverId === solverId.toLowerCase())

  return {
    ...solverCompetition,
    ...solverInfo,
    solverId,
    solver: solverId,
    displayName: solverInfo?.displayName || _(msg`Unknown solver`),
    description: solverInfo?.description || _(msg`Solver identity unavailable (${solverId}).`),
    route: undefined,
    // A registered sovereign lane identifies our operator, not its liquidity provider.
    ...(isOphisSolver
      ? {
          displayName: ophisSolverPublicLabel(solverId),
          description: ophisSolverPublicDescription(solverId),
          image: '/ophis-icon.svg',
          route: ophisSolverRouteLabel(solverId),
        }
      : {}),
  }
}
