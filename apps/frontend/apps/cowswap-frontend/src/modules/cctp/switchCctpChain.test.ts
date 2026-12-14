import { type WalletClient } from 'viem'

import { switchCctpChain } from './cctpWallet.service'

it('adds a missing Arc network with native USDC metadata but never retries a rejected switch', async () => {
  const switching = {
    switchChain: jest.fn().mockRejectedValueOnce({ code: 4902 }).mockResolvedValue(undefined),
    addChain: jest.fn().mockResolvedValue(undefined),
  }
  await switchCctpChain(switching as unknown as WalletClient, 5042)
  expect(switching.addChain).toHaveBeenCalledWith({
    chain: expect.objectContaining({
      id: 5042,
      nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 },
      rpcUrls: { default: { http: ['https://rpc.mainnet.arc.io'] } },
    }),
  })
  expect(switching.switchChain).toHaveBeenCalledTimes(2)
  switching.switchChain.mockRejectedValueOnce({ code: 4001 })
  await expect(switchCctpChain(switching as unknown as WalletClient, 5042)).rejects.toEqual({ code: 4001 })
  expect(switching.addChain).toHaveBeenCalledTimes(1)
})
