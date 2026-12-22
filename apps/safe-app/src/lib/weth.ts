import { Interface } from 'ethers';

// Native-ETH sells go through WRAP-IN-BATCH, not CoW eth-flow. A Safe can batch txs, so it wraps
// its own native ETH to WETH (WETH.deposit{value}) and then sells WETH as a normal ERC-20 order in
// the SAME Safe execution. The order's owner stays the Safe, so the owner-scoped rebate indexer
// (which fetches /trades?owner=<safe>) sees it and the rebate attributes on EVERY chain, exactly as
// for any ERC-20 swap. eth-flow would instead make the order owner the eth-flow CONTRACT: the indexer
// only credits that where Ophis runs its OWN eth-flow contract and scans it (OP only today — it
// re-attributes to order.receiver); on the hosted chains the SHARED CoW eth-flow contract is not
// scanned, so the Ophis fee is still taken but the trader's rebate is lost. A Safe can batch, so it
// never needs eth-flow.
export const WETH_DEPOSIT_IFACE = new Interface(['function deposit() payable']);

// Keep the six previously supported Safe wrap destinations pinned to the CLI addresses.
const OPHIS_WRAPPED_NATIVE: Record<number, string> = {
  1: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
  100: '0xe91D153E0b41518A2Ce8Dd3D7944Fa863463a97d',
  4663: '0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73',
  8453: '0x4200000000000000000000000000000000000006',
  42161: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1',
  11155111: '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14',
};

export function getWethAddress(chainId: number): string {
  const weth = OPHIS_WRAPPED_NATIVE[chainId];
  if (!weth) {
    throw new Error(`Native-ETH selling is unavailable on chain ${chainId} (no known wrapped-native token).`);
  }
  return weth;
}
