import { getMulticallContract, readTokenState, useMultiCallRpcProvider } from '@cowprotocol/multicall'
import { BigNumber } from '@ethersproject/bignumber'

import ms from 'ms.macro'
import useSWR, { SWRConfiguration, SWRResponse } from 'swr'

const SWR_CONFIG: SWRConfiguration = {
  refreshInterval: ms`11s`,
  refreshWhenHidden: false,
  refreshWhenOffline: false,
  revalidateOnFocus: false,
}

export function useNativeTokenBalance(
  account: string | undefined,
  chainId: number,
  swrConfig: SWRConfiguration = SWR_CONFIG,
): SWRResponse<BigNumber | undefined> {
  const provider = useMultiCallRpcProvider()

  return useSWR(
    account && provider ? [account, provider, chainId, 'useNativeTokenBalance'] : null,
    ([account, provider, chainId]) =>
      readTokenState<BigNumber | undefined>(provider, chainId, (source) =>
        getMulticallContract(source).callStatic.getEthBalance(account),
      ),
    swrConfig,
  )
}
