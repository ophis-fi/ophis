import { describe, it, expect, vi, beforeEach } from 'vitest';

// priceTrade prices non-reference tokens via CoW's native_price oracle; mock it so
// these stay pure unit tests (no network).
vi.mock('../src/cow/client.js', () => ({ nativePrice: vi.fn(), OPTIMISM_CHAIN_ID: 10 }));

import { priceDefiLlamaFill, priceSettledTrade, priceTrade } from '../src/pricer.js';
import { nativePrice } from '../src/cow/client.js';

const mockNativePrice = vi.mocked(nativePrice);
const UID = ('0x' + '0a'.repeat(56)) as `0x${string}`;
const WETH = '0x6a023ccd1ff6f2045c3309768ead9e68f978f6e1' as `0x${string}`;   // a non-reference token
const USDC_E = '0xddafbb505ad214d7b80b1f830fccc89b60fb7a83' as `0x${string}`;  // gnosis (100) USD reference, 6dp
const UNI_USDC = '0x078d782b760474a361dda0af3839290b0ef57ad6' as `0x${string}`; // unichain (130) USD reference, 6dp
const ROBINHOOD_USDG = '0x5fc5360d0400a0fd4f2af552add042d716f1d168' as `0x${string}`;

beforeEach(() => { mockNativePrice.mockReset(); });

describe('settled trade volume', () => {
  const usdt = '0xdac17f958d2ee523a2206206994597c13d831ec7';
  const trade = {
    tradeUid: UID, chainId: 1,
    sellToken: '0xa5479b6b7aa8afdb5ed5fd90e79a9b869995786c', sellAmount: 2_500_000_000_000_000_000n,
    buyToken: usdt, buyAmount: 18_880n,
  } as const;

  it('uses the 0.01888 USDT actually received for 2.5 FLW without consulting the inflated oracle', async () => {
    mockNativePrice.mockRejectedValue(new Error('no oracle call expected'));
    expect(await priceSettledTrade(trade)).toBeCloseTo(0.01888, 8);
    expect(await priceSettledTrade({
      ...trade, sellToken: usdt, sellAmount: trade.buyAmount, buyToken: trade.sellToken, buyAmount: trade.sellAmount,
    })).toBeCloseTo(0.01888, 8);
    expect(mockNativePrice).not.toHaveBeenCalled();
  });

  it('uses the chain-specific reference decimals on either side', async () => {
    const bnbUsd = '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d';
    expect(await priceSettledTrade({ ...trade, chainId: 56, buyToken: bnbUsd, buyAmount: 12n * 10n ** 18n })).toBe(12);
    expect(await priceSettledTrade({ ...trade, chainId: 100, sellToken: USDC_E, sellAmount: 1250000n })).toBe(1.25);
    expect(mockNativePrice).not.toHaveBeenCalled();
  });

  it('does not trust an Ethereum USDT lookalike on a different chain or a single inflated quote', async () => {
    mockNativePrice.mockResolvedValueOnce(1e12).mockResolvedValueOnce(1e12).mockResolvedValueOnce(2e12);
    expect(await priceSettledTrade({ ...trade, chainId: 100 })).toBeCloseTo(0.03776, 8);
    expect(mockNativePrice).toHaveBeenCalledTimes(3);
    expect(mockNativePrice).toHaveBeenLastCalledWith(100, usdt);
  });

  it('bounds OV4 volume by the WETH received on Robinhood before applying the reward threshold', async () => {
    mockNativePrice.mockResolvedValueOnce(999.4).mockResolvedValueOnce(737_428_050).mockResolvedValueOnce(1);
    const value = await priceSettledTrade({
      tradeUid: UID, chainId: 4663,
      sellToken: '0x7d236c856aed5493e84b59783bd361c333a82b5d', sellAmount: 100_000_000_000_000n,
      buyToken: '0x0bd7d308f8e1639fab988df18a8011f41eacad73', buyAmount: 4_486_889_738n,
    });
    expect(value).toBeCloseTo(0.000006084512, 11);
    expect(value.toFixed(4)).toBe('0.0000');
  });

  it('bounds a bad buy quote by the executed sell value and handles native wei', async () => {
    mockNativePrice.mockResolvedValueOnce(1e9).mockResolvedValueOnce(1e18);
    const native = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
    expect(await priceSettledTrade({ ...trade, sellToken: native, buyToken: WETH })).toBe(2500);
    expect(mockNativePrice).toHaveBeenCalledTimes(2);
  });

  it('leaves a volatile trade pending when the second price cannot corroborate it', async () => {
    mockNativePrice.mockResolvedValueOnce(1e10).mockResolvedValueOnce(1e9).mockRejectedValueOnce(new Error('NoLiquidity'));
    await expect(priceSettledTrade({ ...trade, buyToken: WETH })).rejects.toThrow('NoLiquidity');
    await expect(priceSettledTrade({ ...trade, buyAmount: 0n })).rejects.toThrow('Invalid executed');
  });
});

// Unichain (130) is sovereign like OP; both serve PER-ATOM native_price (verified
// live: 6-dec USDC ~6.4e8, WETH 1.0), so they price exactly like the hosted chains
// with NO decimals correction. These lock that
// the OP special-case did not leak onto 130 (which would mis-price it by ~1e12).
describe('priceTrade — Unichain (130) prices per-atom, NOT OP-normalized', () => {
  it('self-prices the Unichain USD reference at its 6 decimals (no oracle, no 1e12 correction)', async () => {
    const usd = await priceTrade({ tradeUid: UID, chainId: 130, sellToken: UNI_USDC, sellAmount: 10_000_000_000n });
    expect(usd).toBeCloseTo(10_000, 2);
    expect(mockNativePrice).not.toHaveBeenCalled();
  });

  it('values a non-reference token by the RAW per-atom native_price ratio (identical to a hosted chain)', async () => {
    // np(sell)=2000, np(ref)=1e12 -> 1 WETH (1e18 atoms) = 1e18*2000/1e12/1e6 = $2000.
    // If the OP /1e12 correction wrongly applied to 130, ref would collapse to 1 and usd -> ~2e15.
    mockNativePrice.mockResolvedValueOnce(2000).mockResolvedValueOnce(1_000_000_000_000);
    const usd = await priceTrade({ tradeUid: UID, chainId: 130, sellToken: WETH, sellAmount: 10n ** 18n });
    expect(usd).toBeCloseTo(2000, 4);
  });
});

describe('priceTrade — stablecoin self-pricing', () => {
  it('prices a USD-reference stablecoin sell at ITS decimals, not 18 (regression: was off by 1e12)', async () => {
    // Selling the chain's USD reference is already USD: 10,000 USDC.e @6dp -> $10,000.
    const usd = await priceTrade({ tradeUid: UID, chainId: 100, sellToken: USDC_E, sellAmount: 10_000_000_000n });
    expect(usd).toBeCloseTo(10_000, 2);
    expect(mockNativePrice).not.toHaveBeenCalled(); // short-circuit, no oracle/network
  });

  it('self-prices Robinhood USDG at its verified 6 decimals', async () => {
    const usd = await priceTrade({
      tradeUid: UID,
      chainId: 4663,
      sellToken: ROBINHOOD_USDG,
      sellAmount: 12_345_000_000n,
    });
    expect(usd).toBeCloseTo(12_345, 2);
    expect(mockNativePrice).not.toHaveBeenCalled();
  });
});

describe('priceDefiLlamaFill — settlement-time pricing', () => {
  it('uses the settlement timestamp in the historical-price request', async () => {
    const settlementTimestamp = new Date('2026-08-02T00:00:00Z');
    const timestamp = Math.floor(settlementTimestamp.getTime() / 1000);
    const coin = `xdai:${WETH}`;
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      coins: { [coin]: { decimals: 18, price: 2_000, timestamp } },
    }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const usd = await priceDefiLlamaFill({
      chainId: 100,
      sellToken: WETH,
      sellAmount: 2n * 10n ** 18n,
      settlementTimestamp,
    });

    expect(usd).toBe(4_000);
    expect(fetchMock).toHaveBeenCalledWith(
      `https://coins.llama.fi/prices/historical/${timestamp}/${coin}?searchWidth=4h`,
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    vi.unstubAllGlobals();
  });

  it.each([
    [1, 'ethereum', '0xdac17f958d2ee523a2206206994597c13d831ec7', '0xdac17f958d2ee523a2206206994597c13d831ec7', 6],
    [100, 'xdai', '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee', '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee', 18],
    [137, 'polygon', '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee', '0x0000000000000000000000000000000000001010', 18],
  ] as const)('prices an unlisted sell token from the historical buy side on chain %s', async (chainId, slug, buyToken, priceToken, decimals) => {
    const settlementTimestamp = '2026-09-02T12:07:10Z';
    const timestamp = Math.floor(Date.parse(settlementTimestamp) / 1000);
    const coin = `${slug}:${priceToken}`;
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ coins: {} })))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        coins: { [coin]: { decimals, price: 0.5, timestamp } },
      })));
    vi.stubGlobal('fetch', fetchMock);
    try {
      expect(await priceDefiLlamaFill({
        chainId, sellToken: WETH, sellAmount: 900n * 10n ** 18n,
        buyToken, buyAmount: 3n * 10n ** BigInt(decimals), settlementTimestamp,
      })).toBe(1.5);
      expect(fetchMock).toHaveBeenLastCalledWith(
        `https://coins.llama.fi/prices/historical/${timestamp}/${coin}?searchWidth=4h`,
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([
    { decimals: 18, price: 1, age: 14401 },
    { decimals: -1, price: 1, age: 0 },
    { decimals: 18, price: 0, age: 0 },
  ])('rejects an invalid historical buy-side quote: %j', async ({ decimals, price, age }) => {
    const settlementTimestamp = '2026-09-02T12:07:10Z';
    const timestamp = Math.floor(Date.parse(settlementTimestamp) / 1000);
    const buyToken = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ coins: {} })))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        coins: { [`xdai:${buyToken}`]: { decimals, price, timestamp: timestamp - age } },
      }))));
    try {
      await expect(priceDefiLlamaFill({
        chainId: 100, sellToken: WETH, sellAmount: 1n,
        buyToken, buyAmount: 10n ** 18n, settlementTimestamp,
      })).rejects.toThrow('invalid DefiLlama historical price');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('accepts the ISO timestamp strings returned by raw postgres queries', async () => {
    const settlementTimestamp = '2026-08-06T15:41:40.000Z';
    const timestamp = Math.floor(Date.parse(settlementTimestamp) / 1000);
    const coin = `bsc:${WETH}`;
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      coins: { [coin]: { decimals: 18, price: 1.25, timestamp } },
    }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const usd = await priceDefiLlamaFill({
      chainId: 56,
      sellToken: WETH,
      sellAmount: 2n * 10n ** 18n,
      settlementTimestamp,
    });

    expect(usd).toBe(2.5);
    expect(fetchMock).toHaveBeenCalledWith(
      `https://coins.llama.fi/prices/historical/${timestamp}/${coin}?searchWidth=4h`,
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    vi.unstubAllGlobals();
  });

  it('fails closed on an invalid settlement timestamp', async () => {
    await expect(priceDefiLlamaFill({
      chainId: 100,
      sellToken: WETH,
      sellAmount: 1n,
      settlementTimestamp: 'not-a-timestamp',
    })).rejects.toThrow('invalid settlement timestamp');
  });

  it('self-prices the chain USD reference without a network request', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const usd = await priceDefiLlamaFill({
      chainId: 100,
      sellToken: USDC_E,
      sellAmount: 2_500_000n,
      settlementTimestamp: new Date('2026-08-02T00:00:00Z'),
    });
    expect(usd).toBe(2.5);
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('values a fill from its USD-reference buy side when the sell chain has no price namespace', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const usd = await priceDefiLlamaFill({
      chainId: 4663,
      sellToken: '0x0bd7d308f8e1639fab988df18a8011f41eacad73',
      sellAmount: 2_000_000_000_000_000n,
      buyToken: ROBINHOOD_USDG,
      buyAmount: 3_675_409n,
      settlementTimestamp: new Date('2026-08-04T14:28:53Z'),
    });
    expect(usd).toBe(3.675409);
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

describe('priceTrade — native_price oracle', () => {
  it('values a non-reference token by the native_price ratio (decimals cancel)', async () => {
    // priceTrade fetches the sellToken price first, then the USD-reference price:
    // np(sellToken)=2000 native-wei/atom, np(USDC.e ref)=1e12 native-wei/atom (~$1).
    mockNativePrice.mockResolvedValueOnce(2000).mockResolvedValueOnce(1_000_000_000_000);
    // 1 WETH (1e18 atoms): usd = 1e18 * 2000 / 1e12 / 10^6 = 2000.
    const usd = await priceTrade({ tradeUid: UID, chainId: 100, sellToken: WETH, sellAmount: 10n ** 18n });
    expect(usd).toBeCloseTo(2000, 4);
  });

  it('caches the per-chain USD-reference native_price across trades', async () => {
    mockNativePrice.mockResolvedValue(1_000_000_000_000);
    const cache = new Map<number, number>();
    const row = { tradeUid: UID, chainId: 100, sellToken: WETH, sellAmount: 10n ** 18n } as const;
    await priceTrade(row, cache);
    await priceTrade(row, cache);
    // 2 trades x (sellToken + ref) BUT the ref is cached after trade 1 -> 3 calls, not 4.
    expect(mockNativePrice).toHaveBeenCalledTimes(3);
  });

  it('throws (fail-safe: value_usd left NULL, retried) on a non-positive SELL price', async () => {
    // sell price 0 (couldn't price) with a VALID ref -> must NOT record $0 permanently.
    mockNativePrice.mockResolvedValueOnce(0).mockResolvedValueOnce(1_000_000_000_000);
    await expect(
      priceTrade({ tradeUid: UID, chainId: 100, sellToken: WETH, sellAmount: 1n }),
    ).rejects.toThrow(/native_price/);
  });

  it('throws (fail-safe: value_usd left NULL, retried) on a non-positive REF price', async () => {
    mockNativePrice.mockResolvedValueOnce(2000).mockResolvedValueOnce(0);
    await expect(
      priceTrade({ tradeUid: UID, chainId: 100, sellToken: WETH, sellAmount: 1n }),
    ).rejects.toThrow(/native_price/);
  });
});
