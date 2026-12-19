import { listTrades } from './client.js';
import type { CowTrade } from './types.js';

const API_PAGE_SIZE = 1_000;
const MAX_API_PAGES = 100;

/** Validate every page before using an exact-UID response to repair or retry an order. */
export async function allTradesForUid(
  chainId: number,
  orderUid: `0x${string}`,
  expectedFills: readonly string[] = [],
): Promise<CowTrade[]> {
  const bySettlement = new Map<string, CowTrade>();
  for (let pageNumber = 0; pageNumber < MAX_API_PAGES; pageNumber++) {
    const page = await listTrades({
      chainId,
      orderUid,
      offset: pageNumber * API_PAGE_SIZE,
      limit: API_PAGE_SIZE,
    });
    for (const trade of page) {
      if (trade.orderUid.toLowerCase() !== orderUid.toLowerCase()) {
        throw new Error(`exact-UID response returned a different order: ${trade.orderUid}`);
      }
      bySettlement.set(`${trade.blockNumber}:${trade.logIndex}`, trade);
    }
    if (page.length < API_PAGE_SIZE) {
      if (expectedFills.some(key => !bySettlement.has(key))) throw new Error('Exact-UID response omitted a queued fill');
      return [...bySettlement.values()];
    }
  }
  throw new Error(`exact-UID pagination exceeded ${MAX_API_PAGES} pages for ${orderUid}`);
}
