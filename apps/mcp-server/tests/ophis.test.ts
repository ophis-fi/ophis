import { describe, it, expect, vi } from 'vitest'
import { keccak256, toBytes } from 'viem'

import {
  deterministicStringify,
  buildOphisAppData,
  buildOrder,
  getQuote,
  submitOrder,
  listChains,
  APP_DATA_VERSION,
  ORDER_TYPED_DATA_TYPES,
  extractQuoteAmounts,
  assertLimitWithinSlippage,
  getBalances,
  getGas,
  getPortfolio,
  MAX_PORTFOLIO_CHAINS,
  getTokenChart,
  expectedSurplus,
  resolveToken,
  getIntegratorEarnings,
  validateOrder,
  type Address,
} from '../src/ophis.js'

const OWNER = '0x931e9f531cdd4835Def0dEDE1452BA8aFbe5ff9b' as const
const USDC_OP = '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85' as const
const WETH_OP = '0x4200000000000000000000000000000000000006' as const
const ATTACKER = '0x000000000000000000000000000000000000dEaD' as const
const OPHIS_SAFE = '0x858f0F5eE954846D47155F5203c04aF1819eCeF8' as const
const OP_TOKEN = '0x4200000000000000000000000000000000000042' as const
const OPHIS_OP_SETTLEMENT = '0x310784c7FCE12d578dA6f53460777bAc9718B859'
const NOW = 1_900_000_000

describe('deterministicStringify', () => {
  it('sorts object keys recursively and drops undefined', () => {
    expect(deterministicStringify({ b: 1, a: { d: 2, c: 3 } })).toBe('{"a":{"c":3,"d":2},"b":1}')
    expect(deterministicStringify({ a: undefined, b: 2 })).toBe('{"b":2}')
  })
})

describe('buildOphisAppData', () => {
  it('embeds the CIP-75 partner fee on an Ophis fee chain (Optimism)', () => {
    const ad = buildOphisAppData(10)
    expect(ad.partnerFee).toEqual({ volumeBps: 1, recipient: '0x858f0F5eE954846D47155F5203c04aF1819eCeF8' })
    expect(ad.doc.version).toBe(APP_DATA_VERSION)
    expect(ad.fullAppData).toContain('partnerFee')
    expect(ad.fullAppData).toContain('"appCode":"ophis"')
  })

  it('hash is keccak256 of the exact submitted string, and is deterministic', () => {
    const a = buildOphisAppData(10)
    const b = buildOphisAppData(10)
    expect(a.appDataHash).toBe(b.appDataHash)
    expect(a.fullAppData).toBe(b.fullAppData)
    expect(a.appDataHash).toBe(keccak256(toBytes(a.fullAppData)))
    expect(a.appDataHash).toMatch(/^0x[0-9a-f]{64}$/)
  })

  it('omits partnerFee on a chain Ophis does not charge a fee on', () => {
    // 5 (Goerli) is not in OPHIS_FEE_CHAIN_IDS.
    const ad = buildOphisAppData(5)
    expect(ad.partnerFee).toBeUndefined()
    expect(ad.fullAppData).not.toContain('partnerFee')
  })

  it('embeds metadata.ophisSource.app only when a source is given, and it changes the hash', () => {
    const without = buildOphisAppData(10)
    const withSrc = buildOphisAppData(10, undefined, undefined, 'mcp')
    expect(without.fullAppData).not.toContain('ophisSource')
    expect(withSrc.fullAppData).toContain('"ophisSource":{"app":"mcp"}')
    expect((withSrc.doc.metadata as Record<string, unknown>).ophisSource).toEqual({ app: 'mcp' })
    // Distinct appData string => distinct signed hash.
    expect(withSrc.appDataHash).not.toBe(without.appDataHash)
    expect(withSrc.appDataHash).toBe(keccak256(toBytes(withSrc.fullAppData)))
  })
})

describe('validateOrder (offline preflight)', () => {
  it.each(['sellToken', 'buyToken'] as const)('rejects an externally built Arc native %s', (field) => {
    for (const token of ['0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee', '0x0000000000000000000000000000000000000000']) {
      const arc = validateOrder({ chainId: 5042, order: { [field]: token } }, NOW)
      expect(arc.valid).toBe(false)
      expect(arc.errors).toContainEqual(expect.stringMatching(new RegExp(`Arc \\(5042\\) ${field}.*native-token`)))
    }
    expect(validateOrder({ chainId: 1, order: { [field]: '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee' } }, NOW).valid).toBe(true)
  })

  it('passes a correct Optimism order and echoes the expected wiring', () => {
    const ad = buildOphisAppData(10)
    const r = validateOrder(
      {
        chainId: 10,
        owner: OWNER,
        order: { receiver: OWNER, appData: ad.appDataHash, validTo: NOW + 1200, feeAmount: '0' },
        fullAppData: ad.fullAppData,
        signingDomain: { name: 'Gnosis Protocol', version: 'v2', chainId: 10, verifyingContract: OPHIS_OP_SETTLEMENT },
        orderbookUrl: 'https://optimism-mainnet.ophis.fi',
      },
      NOW,
    )
    expect(r.errors).toEqual([])
    expect(r.valid).toBe(true)
    expect(r.expected.settlement?.toLowerCase()).toBe(OPHIS_OP_SETTLEMENT.toLowerCase())
    expect(r.expected.appCode).toBe('ophis')
  })

  it('rejects signing against external canonical settlement on an Ophis-operated chain', () => {
    const r = validateOrder(
      {
        chainId: 10,
        signingDomain: {
          name: 'Gnosis Protocol',
          version: 'v2',
          chainId: 10,
          verifyingContract: '0x9008D19f58AAbD9eD0D60971565AA8510560ab41',
        },
      },
      NOW,
    )
    expect(r.valid).toBe(false)
    expect(r.errors.some((e) => /canonical settlement/i.test(e) && e.includes(OPHIS_OP_SETTLEMENT))).toBe(true)
  })

  it('rejects api.cow.fi as the orderbook host on an Ophis-operated chain', () => {
    const r = validateOrder({ chainId: 10, orderbookUrl: 'https://api.cow.fi/mainnet' }, NOW)
    expect(r.valid).toBe(false)
    expect(r.errors.some((e) => /api\.cow\.fi/.test(e) && /bypass/i.test(e))).toBe(true)
  })

  it('flags an appData hash mismatch (the classic silent killer)', () => {
    const ad = buildOphisAppData(10)
    const r = validateOrder(
      { chainId: 10, order: { appData: '0x' + '11'.repeat(32) }, fullAppData: ad.fullAppData },
      NOW,
    )
    expect(r.valid).toBe(false)
    expect(r.errors.some((e) => /does not hash to order\.appData/.test(e))).toBe(true)
  })

  it('warns (not errors) on a non-ophis appCode', () => {
    const doc = JSON.stringify({ version: APP_DATA_VERSION, appCode: 'notophis', metadata: {} })
    const r = validateOrder({ chainId: 10, fullAppData: doc }, NOW)
    expect(r.warnings.some((w) => /appCode/.test(w) && /referral attribution/i.test(w))).toBe(true)
    expect(r.warnings.some((w) => /partnerFee/.test(w) && /referral attribution/i.test(w))).toBe(true)
    expect(r.warnings.join(' ')).not.toMatch(/rebate|payout/i)
  })

  it('errors when the receiver is not the owner (drain guard)', () => {
    const r = validateOrder({ chainId: 10, owner: OWNER, order: { receiver: ATTACKER } }, NOW)
    expect(r.valid).toBe(false)
    expect(r.errors.some((e) => /receiver/.test(e) && /drain guard/i.test(e))).toBe(true)
  })

  it('errors on an expired validTo', () => {
    const r = validateOrder({ chainId: 10, order: { validTo: NOW - 1 } }, NOW)
    expect(r.valid).toBe(false)
    expect(r.errors.some((e) => /expired/i.test(e))).toBe(true)
  })

  it('errors on a non-zero signed feeAmount', () => {
    const r = validateOrder({ chainId: 10, order: { feeAmount: '1000' } }, NOW)
    expect(r.valid).toBe(false)
    expect(r.errors.some((e) => /feeAmount/.test(e))).toBe(true)
  })

  it('errors on a partnerFee entry with out-of-range bps', () => {
    const doc = JSON.stringify({
      version: APP_DATA_VERSION,
      appCode: 'ophis',
      metadata: { partnerFee: [{ recipient: OWNER, volumeBps: 250 }] },
    })
    const r = validateOrder({ chainId: 10, fullAppData: doc }, NOW)
    expect(r.valid).toBe(false)
    expect(r.errors.some((e) => /exactly one valid Volume or PriceImprovement policy/.test(e))).toBe(true)
  })

  it('errors on a non-tradeable chain and lists tradeable ids', () => {
    const r = validateOrder({ chainId: 999999 }, NOW)
    expect(r.valid).toBe(false)
    expect(r.errors.some((e) => /not tradeable/.test(e))).toBe(true)
  })

  it('rejects api.cow.fi/mainnet on Gnosis (100): host matches but the path is the wrong chain', () => {
    // Gnosis is externally hosted at api.cow.fi/xdai. A host-only check would accept the
    // mainnet path because both share the api.cow.fi host; the full-base compare
    // catches the wrong-chain path.
    const r = validateOrder({ chainId: 100, orderbookUrl: 'https://api.cow.fi/mainnet' }, NOW)
    expect(r.valid).toBe(false)
    expect(r.errors.some((e) => /wrong for chain 100/.test(e) && /api\.cow\.fi\/xdai/.test(e))).toBe(true)
  })

  it('rejects a partnerFee whose recipient is not the allowlisted Ophis Safe (backend allowlist)', () => {
    const doc = JSON.stringify({
      version: APP_DATA_VERSION,
      appCode: 'ophis',
      metadata: { partnerFee: { recipient: ATTACKER, volumeBps: 5 } },
    })
    const r = validateOrder({ chainId: 10, fullAppData: doc }, NOW)
    expect(r.valid).toBe(false)
    expect(r.errors.some((e) => /no entry paying the Ophis recipient/i.test(e) && e.includes(OPHIS_SAFE))).toBe(true)
  })

  it('accepts a referral code that is only creditable after the indexer trims + lowercases it', () => {
    // "ACME-Bot_1" is not byte-for-byte canonical, but the rebate indexer normalizes
    // (trim + lowercase) to "acme-bot_1" before matching, so it IS creditable.
    const doc = JSON.stringify({
      version: APP_DATA_VERSION,
      appCode: 'ophis',
      metadata: {
        partnerFee: { recipient: OPHIS_SAFE, volumeBps: 1 },
        ophisReferrer: { code: 'ACME-Bot_1' },
      },
    })
    const r = validateOrder({ chainId: 10, fullAppData: doc }, NOW)
    expect(r.errors.some((e) => /ophisReferrer/.test(e))).toBe(false)
    expect(r.valid).toBe(true)
  })

  it('accepts the 1 bp sovereign base on a non-stable Optimism pair', () => {
    const doc = JSON.stringify({
      version: APP_DATA_VERSION,
      appCode: 'ophis',
      metadata: { partnerFee: { recipient: OPHIS_SAFE, volumeBps: 1 } },
    })
    const r = validateOrder({ chainId: 10, order: { sellToken: WETH_OP, buyToken: OP_TOKEN }, fullAppData: doc }, NOW)
    expect(r.errors.some((e) => /Volume floor/i.test(e))).toBe(false)
    expect(r.valid).toBe(true)
  })

  it('accepts the complete volatile policy on a hosted chain', () => {
    const doc = JSON.stringify({
      version: APP_DATA_VERSION,
      appCode: 'ophis',
      metadata: {
        partnerFee: [
          { recipient: OPHIS_SAFE, volumeBps: 1 },
          { recipient: OPHIS_SAFE, priceImprovementBps: 8_000, maxVolumeBps: 99 },
        ],
      },
    })
    expect(validateOrder({ chainId: 1, fullAppData: doc }, NOW).valid).toBe(true)
  })

  it('rejects a hosted policy missing the improvement entry', () => {
    const doc = JSON.stringify({
      version: APP_DATA_VERSION,
      appCode: 'ophis',
      metadata: { partnerFee: { recipient: OPHIS_SAFE, volumeBps: 1 } },
    })
    const r = validateOrder({ chainId: 1, fullAppData: doc }, NOW)
    expect(r.valid).toBe(false)
    expect(r.errors.some((e) => /exactly one canonical Ophis PriceImprovement/i.test(e))).toBe(true)
  })

  it('rejects a stacked non-Ophis partnerFee recipient (backend allowlist rejects the whole order)', () => {
    // The Ophis entry is present (so no missing-recipient error), but a stacked
    // own-fee entry to a foreign recipient makes the backend reject the WHOLE
    // order unless that address is independently allowlisted. A caller that gates
    // on valid must not sign it, so this is an error (valid=false), not a warning.
    const doc = JSON.stringify({
      version: APP_DATA_VERSION,
      appCode: 'ophis',
      metadata: {
        partnerFee: [
          { recipient: OPHIS_SAFE, volumeBps: 1 },
          { recipient: ATTACKER, volumeBps: 30 },
        ],
      },
    })
    const r = validateOrder({ chainId: 10, fullAppData: doc }, NOW)
    expect(r.valid).toBe(false)
    expect(r.errors.some((e) => /not the Ophis recipient/i.test(e) && /allowlist/i.test(e) && e.includes(ATTACKER))).toBe(true)
  })

})

describe('buildOrder', () => {
  const base = {
    chainId: 10,
    owner: OWNER,
    sellToken: USDC_OP,
    buyToken: WETH_OP,
    sellAmount: '1000000',
    buyAmount: '250000000000000',
    kind: 'sell' as const,
  }

  it('pins the receiver to the owner by default', () => {
    const o = buildOrder(base, NOW)
    expect(o.order.receiver.toLowerCase()).toBe(OWNER.toLowerCase())
  })

  it('uses the NON-canonical Ophis settlement contract on Optimism', () => {
    const o = buildOrder(base, NOW)
    expect(o.signing.domain.verifyingContract).toBe(OPHIS_OP_SETTLEMENT)
    expect(o.signing.domain.name).toBe('Gnosis Protocol')
    expect(o.signing.domain.chainId).toBe(10)
    expect(o.signing.primaryType).toBe('Order')
    expect(ORDER_TYPED_DATA_TYPES.Order).toHaveLength(12)
  })

  it('order.appData equals the returned appDataHash (the signed bytes32)', () => {
    const o = buildOrder(base, NOW)
    expect(o.order.appData).toBe(o.appDataHash)
    expect(o.order.appData).toBe(keccak256(toBytes(o.fullAppData)))
  })

  it('computes validTo from nowSeconds + validForSeconds (default 1200)', () => {
    expect(buildOrder(base, NOW).order.validTo).toBe(NOW + 1200)
    expect(buildOrder({ ...base, validForSeconds: 60 }, NOW).order.validTo).toBe(NOW + 60)
  })

  it('allows an explicit unsafeCustomReceiver but keeps it deliberate', () => {
    const o = buildOrder({ ...base, unsafeCustomReceiver: ATTACKER }, NOW)
    expect(o.order.receiver.toLowerCase()).toBe(ATTACKER.toLowerCase())
  })

  it('rejects malformed addresses and non-atom amounts', () => {
    expect(() => buildOrder({ ...base, sellToken: 'not-an-address' as never }, NOW)).toThrow()
    expect(() => buildOrder({ ...base, sellAmount: '0' }, NOW)).toThrow()
    expect(() => buildOrder({ ...base, sellAmount: '1.5' }, NOW)).toThrow()
  })

  it('rejects amounts above uint256 max, accepts exactly max', () => {
    const over = (2n ** 256n).toString()
    const max = (2n ** 256n - 1n).toString()
    expect(() => buildOrder({ ...base, sellAmount: over }, NOW)).toThrow()
    expect(() => buildOrder({ ...base, buyAmount: over }, NOW)).toThrow()
    expect(() => buildOrder({ ...base, feeAmount: over }, NOW)).toThrow()
    expect(() => buildOrder({ ...base, sellAmount: max, buyAmount: max }, NOW)).not.toThrow()
  })

  it('caps slippageBips at 50%; the PURE lib does not itself price-check (the MCP handler does)', () => {
    expect(() => buildOrder({ ...base, slippageBips: 5001 }, NOW)).toThrow()
    expect(() => buildOrder({ ...base, slippageBips: 5000 }, NOW)).not.toThrow()
    // buildOrder stays PURE (no network/quote): a "min out = 1" limit passes the lib.
    // Slippage is ENFORCED against a server-fetched quote in the MCP build_order
    // handler (getQuote + assertLimitWithinSlippage), which is tested via those units.
    expect(() => buildOrder({ ...base, buyAmount: '1', slippageBips: 100 }, NOW)).not.toThrow()
  })
})

describe('getQuote (enforcement-quote lifetime)', () => {
  const base = {
    chainId: 10,
    sellToken: USDC_OP,
    buyToken: WETH_OP,
    kind: 'sell' as const,
    amount: '1000000',
    from: OWNER,
  }

  // Stub fetch that snapshots the request body so we can assert what lifetime
  // field the quote is requested for (validTo vs validFor) at the wire level.
  function captureFetch() {
    let captured: string | undefined
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      captured = init.body as string
      return new Response(JSON.stringify({ quote: {} }), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as unknown as typeof fetch
    return { fetchImpl, body: () => JSON.parse(captured ?? '{}') as Record<string, unknown> }
  }

  it.each(['sellToken', 'buyToken'] as const)('rejects Arc native %s before requesting a quote', async (field) => {
    const fetchImpl = vi.fn<typeof fetch>()
    await expect(getQuote({ ...base, chainId: 5042, [field]: '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee' }, fetchImpl))
      .rejects.toThrow(/Arc \(5042\).*native-token/)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('retries a transient quote once with the identical request', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('busy', { status: 503, headers: { 'retry-after': '0' } }))
      .mockResolvedValueOnce(jsonResponse({ quote: { buyAmount: '100' } }))
    await expect(getQuote(base, fetchImpl)).resolves.toEqual({ quote: { buyAmount: '100' } })
    const [first, second] = fetchImpl.mock.calls
    expect(second[0]).toBe(first[0])
    expect(second[1]?.body).toBe(first[1]?.body)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it.each([400, 429, 503])('respects rejection or a long retry-after (%i)', async status => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response('busy', { status, headers: { 'retry-after': '60' } }))
    await expect(getQuote(base, fetchImpl)).rejects.toThrow(String(status))
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('still requests non-Arc native-token buy quotes', async () => {
    const cap = captureFetch()
    await getQuote({ ...base, chainId: 1, buyToken: '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee' }, cap.fetchImpl)
    expect(String(cap.body().buyToken).toLowerCase()).toBe('0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee')
  })

  it('quotes for the EXACT absolute validTo when supplied; validForSeconds is ignored', async () => {
    // This is the order-lifetime alignment the build_order handler relies on: the
    // enforcement quote must describe the SAME order being signed, not a relative
    // window that re-anchors to the orderbook's later request-receive time.
    const cap = captureFetch()
    await getQuote({ ...base, validTo: NOW + 60, validForSeconds: 999 }, cap.fetchImpl)
    const body = cap.body()
    expect(body.validTo).toBe(NOW + 60)
    expect(body.validFor).toBeUndefined()
  })

  it('falls back to a relative validFor window when no validTo is given', async () => {
    const cap = captureFetch()
    await getQuote({ ...base, validForSeconds: 300 }, cap.fetchImpl)
    const body = cap.body()
    expect(body.validFor).toBe(300)
    expect(body.validTo).toBeUndefined()
  })

  it('defaults validFor to 1200 when neither validTo nor validForSeconds is set', async () => {
    const cap = captureFetch()
    await getQuote(base, cap.fetchImpl)
    const body = cap.body()
    expect(body.validFor).toBe(1200)
    expect(body.validTo).toBeUndefined()
  })
})

describe('submitOrder (relay guards — no network on the throw paths)', () => {
  const base = {
    chainId: 10,
    owner: OWNER,
    sellToken: USDC_OP,
    buyToken: WETH_OP,
    sellAmount: '1000000',
    buyAmount: '250000000000000',
    kind: 'sell' as const,
  }
  const SIG = '0x' + 'ab'.repeat(65)

  it.each(['sellToken', 'buyToken'] as const)('rejects Arc native %s in an externally signed order before relay', async (field) => {
    const built = buildOrder({ ...base, chainId: 5042 }, NOW)
    const fetchImpl = vi.fn<typeof fetch>()
    await expect(submitOrder({
      chainId: 5042, order: { ...built.order, [field]: '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee' },
      signature: SIG, from: OWNER, fullAppData: built.fullAppData,
    }, fetchImpl)).rejects.toThrow(/Arc \(5042\).*native-token/)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it.each([5042, 1])('preserves supported token amounts when relaying chain %s', async (chainId) => {
    const built = buildOrder({
      ...base, chainId,
      sellToken: '0x3600000000000000000000000000000000000000',
      buyToken: chainId === 5042 ? '0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1' : '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
      buyAmount: '800000',
    }, NOW)
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify('0xUID'), { status: 200 }))
    await submitOrder({ chainId, order: built.order, signature: SIG, from: OWNER, fullAppData: built.fullAppData }, fetchImpl)
    const body = JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body))
    expect(body).toMatchObject({ sellAmount: '1000000', buyAmount: '800000' })
    expect(String(body.buyToken).toLowerCase()).toBe(built.order.buyToken.toLowerCase())
  })

  it('REFUSES to relay a non-owner receiver without allowCustomReceiver (drain guard)', async () => {
    const drain = buildOrder({ ...base, unsafeCustomReceiver: ATTACKER }, NOW)
    await expect(
      submitOrder({ chainId: 10, order: drain.order, signature: SIG, from: OWNER, fullAppData: drain.fullAppData }),
    ).rejects.toThrow(/receiver/i)
  })

  it('REFUSES fullAppData that does not hash to order.appData', async () => {
    const o = buildOrder(base, NOW)
    await expect(
      submitOrder({ chainId: 10, order: o.order, signature: SIG, from: OWNER, fullAppData: '{"tampered":true}' }),
    ).rejects.toThrow(/hash/i)
  })

  it('rejects a malformed signature before any network call', async () => {
    const o = buildOrder(base, NOW)
    await expect(
      submitOrder({ chainId: 10, order: o.order, signature: 'nope', from: OWNER, fullAppData: o.fullAppData }),
    ).rejects.toThrow(/signature/i)
  })

  it('relays when receiver is the owner and appData matches (stubbed fetch)', async () => {
    const o = buildOrder(base, NOW)
    const stub = (async () =>
      new Response(JSON.stringify('0xUID'), { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch
    const r = await submitOrder({ chainId: 10, order: o.order, signature: SIG, from: OWNER, fullAppData: o.fullAppData }, stub)
    expect(r).toBe('0xUID')
  })
})

describe('listChains', () => {
  it('exposes Arc with a usable ERC-20 signing domain and Volume-only fee', () => {
    const arc = listChains().tradeable.find((c) => c.chainId === 5042)
    expect(arc).toEqual({
      chainId: 5042,
      name: 'Arc',
      ophisOperated: true,
      settlement: '0x78799F98276efba1EdeeD32eae03a3fd8Cdfec3A',
      orderbookUrl: 'https://arc-mainnet.ophis.fi',
      partnerFee: { volumeBps: 1, recipient: OPHIS_SAFE },
    })
    const built = buildOrder({
      chainId: 5042,
      owner: OWNER,
      sellToken: '0x3600000000000000000000000000000000000000',
      buyToken: '0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1',
      sellAmount: '1000000',
      buyAmount: '800000',
      kind: 'sell',
    }, NOW)
    expect(built.signing.domain).toEqual({
      name: 'Gnosis Protocol', version: 'v2', chainId: 5042, verifyingContract: arc?.settlement,
    })
    expect(built.orderbookUrl).toBe(arc?.orderbookUrl)
    expect(validateOrder({
      chainId: 5042, owner: OWNER, order: built.order, fullAppData: built.fullAppData,
      signingDomain: built.signing.domain, orderbookUrl: built.orderbookUrl,
    }, NOW).errors).toEqual([])
  })

  it('puts Optimism in tradeable with the non-canonical settlement + live orderbook', () => {
    const op = listChains().tradeable.find((c) => c.chainId === 10)
    expect(op?.ophisOperated).toBe(true)
    expect(op?.settlement).toBe(OPHIS_OP_SETTLEMENT)
    expect(op?.orderbookUrl).toBe('https://optimism-mainnet.ophis.fi')
    expect(op?.partnerFee).toEqual({ volumeBps: 1, recipient: OPHIS_SAFE })
  })

  it('does not advertise retired Unichain', () => {
    const uni = listChains().tradeable.find((c) => c.chainId === 130)
    expect(uni).toBeUndefined()
  })

  it('exposes Robinhood Chain with the deployed settlement and public orderbook', () => {
    const robinhood = listChains().tradeable.find((c) => c.chainId === 4663)
    expect(robinhood?.name).toBe('Robinhood Chain')
    expect(robinhood?.settlement).toBe('0x886d9fd312F442C4E1f3cdeAE7b4AB73493e57cD')
    expect(robinhood?.orderbookUrl).toBe('https://robinhood-mainnet.ophis.fi')
  })

  it('puts Ethereum mainnet in tradeable with the canonical settlement', () => {
    const eth = listChains().tradeable.find((c) => c.chainId === 1)
    expect(eth?.ophisOperated).toBe(false)
    expect(eth?.settlement).toBe('0x9008D19f58AAbD9eD0D60971565AA8510560ab41')
  })

  it('does not expose retired chains through the fee-chain registry', () => {
    const { tradeable, paused } = listChains()
    expect(paused).toEqual([])
    // Every tradeable chain has a real orderbook URL (no dead-ends).
    expect(tradeable.every((c) => typeof c.orderbookUrl === 'string')).toBe(true)
  })
})

describe('extractQuoteAmounts', () => {
  it('extracts sell/buy atoms from an orderbook quote response', () => {
    expect(extractQuoteAmounts({ quote: { sellAmount: '1000000', buyAmount: '250000000000000' } })).toEqual({
      sellAmount: '1000000',
      buyAmount: '250000000000000',
    })
  })

  it('returns null for missing or malformed amounts', () => {
    expect(extractQuoteAmounts(null)).toBeNull()
    expect(extractQuoteAmounts({})).toBeNull()
    expect(extractQuoteAmounts({ quote: {} })).toBeNull()
    expect(extractQuoteAmounts({ quote: { sellAmount: '1.5', buyAmount: '1' } })).toBeNull()
    expect(extractQuoteAmounts({ quote: { sellAmount: 1000000, buyAmount: '1' } })).toBeNull()
  })
})

describe('assertLimitWithinSlippage (trusted-quote enforcement)', () => {
  const fair = { sellAmount: '1000000', buyAmount: '250000000000000' }

  it('accepts a sell min-out within slippage of the quote', () => {
    expect(() => assertLimitWithinSlippage('sell', '1000000', fair.buyAmount, fair, 100)).not.toThrow()
    const floor = ((250000000000000n * 9900n) / 10000n).toString() // exactly 1% below
    expect(() => assertLimitWithinSlippage('sell', '1000000', floor, fair, 100)).not.toThrow()
  })

  it('rejects a sell min-out below the slippage floor (the "min out = 1" attack)', () => {
    expect(() => assertLimitWithinSlippage('sell', '1000000', '1', fair, 100)).toThrow()
  })

  it('accepts a buy max-in within slippage and rejects one above', () => {
    expect(() => assertLimitWithinSlippage('buy', fair.sellAmount, '250000000000000', fair, 100)).not.toThrow()
    expect(() => assertLimitWithinSlippage('buy', '100000000000', '250000000000000', fair, 100)).toThrow()
  })

  it('defaults to a 100-bps (1%) backstop when slippageBips is omitted', () => {
    expect(() => assertLimitWithinSlippage('sell', '1000000', '1', fair)).toThrow() // far below the 1% floor
    const floor = ((250000000000000n * 9900n) / 10000n).toString() // exactly 1% below -> within the default
    expect(() => assertLimitWithinSlippage('sell', '1000000', floor, fair)).not.toThrow()
    const below = ((250000000000000n * 9800n) / 10000n).toString() // 2% below -> past the 1% default
    expect(() => assertLimitWithinSlippage('sell', '1000000', below, fair)).toThrow()
  })

  it('widens the bound by the CIP-75 partner fee so legit fee-chain orders are not false-rejected', () => {
    // A signed order on a fee chain is net of the partner fee: with 50 bips slippage
    // and a 10 bips partner fee, the legit min-out sits ~60 bips below the raw quote.
    const out60 = ((250000000000000n * (10000n - 60n)) / 10000n).toString()
    // Without the partner fee (bound = 50 bips) the 60-bips-below limit is rejected...
    expect(() => assertLimitWithinSlippage('sell', '1000000', out60, fair, 50)).toThrow()
    // ...but passing partnerFeeBps = 10 widens the bound to 60 bips and it passes.
    expect(() => assertLimitWithinSlippage('sell', '1000000', out60, fair, 50, 10)).not.toThrow()
    // Symmetric on the buy side: a max-in 60 bips above the quote needs the fee allowance.
    const in60 = ((1000000n * (10000n + 60n)) / 10000n).toString()
    expect(() => assertLimitWithinSlippage('buy', in60, '250000000000000', fair, 50)).toThrow()
    expect(() => assertLimitWithinSlippage('buy', in60, '250000000000000', fair, 50, 10)).not.toThrow()
    // The fee allowance does NOT rescue the "min out = 1" attack (still way past the band).
    expect(() => assertLimitWithinSlippage('sell', '1000000', '1', fair, 50, 10)).toThrow()
  })
})

// --- agent data tools (balances / portfolio / gas / chart / surplus) --------

/** Build a JSON Response for a mocked fetch. */
function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

describe('getBalances / getGas / getPortfolio guards (no network)', () => {
  it('rejects an invalid chainId', async () => {
    await expect(getBalances({ chainId: 0, owner: OWNER })).rejects.toThrow(/invalid chainId/)
  })

  it('rejects more than 50 tokens', async () => {
    const tokens = Array(51).fill(USDC_OP)
    await expect(getBalances({ chainId: 10, owner: OWNER, tokens })).rejects.toThrow(/at most 50 tokens/)
  })

  it('rejects a chain with no public RPC (and no override)', async () => {
    // 9745 (Plasma) has no built-in keyless RPC.
    await expect(getBalances({ chainId: 9745, owner: OWNER })).rejects.toThrow(/no public RPC/)
    await expect(getGas({ chainId: 9745 })).rejects.toThrow(/no public RPC/)
  })

  it('portfolio caps the chain count and filters unsupported chains without a network call', async () => {
    await expect(getPortfolio({ owner: OWNER, chainIds: Array(MAX_PORTFOLIO_CHAINS + 1).fill(10) }))
      .rejects.toThrow(`at most ${MAX_PORTFOLIO_CHAINS} chains`)
    // An unsupported chain is filtered out -> no chains -> no RPC call.
    const res = await getPortfolio({ owner: OWNER, chainIds: [9745] })
    expect(res.chains).toEqual([])
    expect(res.owner).toBe(OWNER)
  })

  it('reads every built-in RPC chain including Arc when chainIds is omitted', async () => {
    const rpc = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      jsonResponse({ jsonrpc: '2.0', id: 1, result: '0x0' }),
    )
    try {
      const result = await getPortfolio({ owner: OWNER })
      expect(result.chains).toHaveLength(MAX_PORTFOLIO_CHAINS)
      expect(result.chains.every((chain) => !('error' in chain))).toBe(true)
      expect(result.chains.find((chain) => chain.chainId === 5042)).toMatchObject({
        native: { symbol: 'USDC', decimals: 18, raw: '0', formatted: '0' },
      })
      expect(rpc).toHaveBeenCalledTimes(MAX_PORTFOLIO_CHAINS)
    } finally {
      rpc.mockRestore()
    }
  })

  it('caps the total token fan-out across all chains without a network call', async () => {
    // 3 chains x 50 tokens = 150 total token reads, over the 100 cap.
    const tokensByChain = { 10: Array(50).fill(USDC_OP), 8453: Array(50).fill(USDC_OP), 42161: Array(50).fill(USDC_OP) }
    await expect(
      getPortfolio({ owner: OWNER, chainIds: [10, 8453, 42161], tokensByChain }),
    ).rejects.toThrow(/at most 100 token reads total/)
  })
})

describe('getTokenChart', () => {
  it('throws on a chain GeckoTerminal does not map', async () => {
    await expect(getTokenChart({ chainId: 9745, token: USDC_OP as Address })).rejects.toThrow(/no network mapping/)
  })

  it.each(['base', 'quote'])('returns candles for the requested token on the %s side', async side => {
    // A real-looking EVM pool address: the R1 guard rejects anything not isAddress.
    const POOL = '0xc1738d90e2e26c35784a0d3e3d8a9f795074bca4'
    const fetchMock = (async (url: string) => {
      if (String(url).includes('/ohlcv/')) {
        expect(new URL(url).searchParams.get('token')).toBe(USDC_OP.toLowerCase())
        expect(new URL(url).searchParams.get('currency')).toBe('usd')
        return jsonResponse({ meta: { [side]: { address: USDC_OP } }, data: { attributes: { ohlcv_list: [[1_700_000_000, 1, 2, 0.5, 1.5, 1000]] } } })
      }
      if (String(url).includes('/pools')) {
        return jsonResponse({ data: [{ attributes: { address: POOL } }] })
      }
      throw new Error(`unexpected url ${url}`)
    }) as unknown as typeof fetch

    const res = await getTokenChart({ chainId: 10, token: USDC_OP as Address, timeframe: 'day', limit: 1 }, fetchMock)
    expect(res.network).toBe('optimism')
    expect(res.pool).toBe(POOL)
    expect(res.candles).toHaveLength(1)
    expect(res.candles[0]).toEqual({ t: 1_700_000_000, o: 1, h: 2, l: 0.5, c: 1.5, v: 1000 })
  })

  it('caches validated reads and recovers after invalid JSON and mismatched token metadata', async () => {
    const cache = new Map<string, Response>()
    vi.stubGlobal('caches', { open: async () => ({
      match: async (key: string) => cache.get(key)?.clone(),
      put: async (key: string, value: Response) => { cache.set(key, value) },
    }) })
    try {
      const fetchImpl = vi.fn<typeof fetch>()
        .mockResolvedValueOnce(new Response('invalid JSON'))
        .mockResolvedValueOnce(jsonResponse({ data: [{ attributes: { address: WETH_OP } }] }))
        .mockResolvedValueOnce(jsonResponse({ meta: { base: { address: WETH_OP } }, data: {} }))
        .mockResolvedValueOnce(jsonResponse({
          meta: { quote: { address: USDC_OP } },
          data: { attributes: { ohlcv_list: [[1700000000, 1, 1, 1, 1, 100]] } },
        }))
      const request = { chainId: 10, token: USDC_OP }
      await expect(getTokenChart(request, fetchImpl)).rejects.toThrow()
      await expect(getTokenChart(request, fetchImpl)).rejects.toThrow(/different or unidentified token/)
      const recovered = await getTokenChart(request, fetchImpl)
      expect(recovered.candles[0].c).toBe(1)
      expect(await getTokenChart(request, fetchImpl)).toEqual(recovered)
      expect(fetchImpl).toHaveBeenCalledTimes(4)
    } finally { vi.unstubAllGlobals() }
  })

  it('reports the upstream retry interval on a cold chart rate limit', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 429, headers: { 'retry-after': '30' } }))
    await expect(getTokenChart({ chainId: 10, token: USDC_OP }, fetchImpl)).rejects.toThrow(/retry after 30 seconds/)
  })

  it('rejects a non-EVM / malformed pool address from the upstream (R1 guard)', async () => {
    const fetchMock = (async (url: string) => {
      // A non-EVM (Solana-style) pool id that is not isAddress — must not be
      // interpolated into the OHLCV URL.
      if (String(url).includes('/pools')) {
        return jsonResponse({ data: [{ attributes: { address: 'So11111111111111111111111111111111111111112' } }] })
      }
      throw new Error('OHLCV fetch must NOT run for an invalid pool address')
    }) as unknown as typeof fetch

    const res = await getTokenChart({ chainId: 10, token: USDC_OP as Address }, fetchMock)
    expect(res.pool).toBeNull()
    expect(res.candles).toEqual([])
  })

  it('returns empty candles when the token has no pool', async () => {
    const fetchMock = (async () => jsonResponse({ data: [] })) as unknown as typeof fetch
    const res = await getTokenChart({ chainId: 10, token: USDC_OP as Address }, fetchMock)
    expect(res.pool).toBeNull()
    expect(res.candles).toEqual([])
  })
})

describe('expectedSurplus', () => {
  it('computes beatBps when Ophis returns more than the reference', async () => {
    const fetchMock = (async (url: string) => {
      if (String(url).includes('/api/v1/quote')) {
        return jsonResponse({ quote: { sellAmount: '1000000', buyAmount: '600', feeAmount: '0' } })
      }
      if (String(url).startsWith('https://aggregator-api.kyberswap.com/')) {
        return jsonResponse({ data: { routeSummary: { amountOut: '597' } } })
      }
      throw new Error(`unexpected url ${url}`)
    }) as unknown as typeof fetch

    const res = await expectedSurplus(
      { chainId: 10, sellToken: USDC_OP as Address, buyToken: WETH_OP as Address, sellAmount: '1000000', from: OWNER },
      fetchMock,
    )
    expect(res.ophisBuyAmount).toBe('600')
    expect(res.reference).toEqual({ name: 'kyberswap', buyAmount: '597' })
    // (600 - 597) / 597 * 10000 ≈ 50 bps
    expect(res.beatBps).toBe(50)
  })

  it('reports no reference on a chain without a KyberSwap slug', async () => {
    const fetchMock = (async (url: string) => {
      if (String(url).includes('/api/v1/quote')) {
        return jsonResponse({ quote: { sellAmount: '1000000', buyAmount: '600', feeAmount: '0' } })
      }
      throw new Error(`unexpected url ${url}`)
    }) as unknown as typeof fetch

    // 100 (Gnosis) is a tradeable Ophis chain but has no KyberSwap reference slug.
    const res = await expectedSurplus(
      { chainId: 100, sellToken: USDC_OP as Address, buyToken: WETH_OP as Address, sellAmount: '1000000', from: OWNER },
      fetchMock,
    )
    expect(res.reference).toBeNull()
    expect(res.beatBps).toBeNull()
    expect(res.note).toMatch(/No reference aggregator/)
  })

  it('returns a null Ophis amount (not a throw) when the route is unquotable', async () => {
    const fetchMock = (async (url: string) => {
      if (String(url).includes('/api/v1/quote')) return jsonResponse({ error: 'NoLiquidity' }, 400)
      if (String(url).startsWith('https://aggregator-api.kyberswap.com/')) return jsonResponse({ data: { routeSummary: { amountOut: '597' } } })
      throw new Error(`unexpected url ${url}`)
    }) as unknown as typeof fetch

    const res = await expectedSurplus(
      { chainId: 10, sellToken: USDC_OP as Address, buyToken: WETH_OP as Address, sellAmount: '1000000', from: OWNER },
      fetchMock,
    )
    expect(res.ophisBuyAmount).toBeNull()
    expect(res.beatBps).toBeNull()
  })
})

describe('resolveToken (fail-closed canonical symbol resolution)', () => {
  const USDC_ETH = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
  const WETH_ETH = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2'
  const list = (tokens: unknown[]) => (async () => jsonResponse({ tokens })) as unknown as typeof fetch

  it('resolves a canonical token (case-insensitive) with checksummed address + decimals', async () => {
    const res = await resolveToken(
      { chainId: 1, symbol: 'usdc' },
      list([
        { chainId: 1, address: USDC_ETH.toLowerCase(), symbol: 'USDC', decimals: 6, name: 'USD Coin' },
        { chainId: 1, address: WETH_ETH, symbol: 'WETH', decimals: 18, name: 'Wrapped Ether' },
      ]),
    )
    expect(res.found).toBe(true)
    expect(res.ambiguous).toBe(false)
    expect(res.canonical?.address).toBe(USDC_ETH) // EIP-55 checksummed from a lowercase input
    expect(res.canonical?.decimals).toBe(6)
    expect(res.matches).toHaveLength(1)
  })

  it('returns NO canonical (fail-closed) when several trusted tokens share the symbol', async () => {
    const res = await resolveToken(
      { chainId: 1, symbol: 'USDC' },
      list([
        { chainId: 1, address: USDC_ETH, symbol: 'USDC', decimals: 6, name: 'USD Coin' },
        { chainId: 1, address: ATTACKER, symbol: 'USDC', decimals: 6, name: 'Bridged USDC' },
      ]),
    )
    expect(res.ambiguous).toBe(true)
    expect(res.matches).toHaveLength(2)
    expect(res.canonical).toBeNull() // ambiguous -> no single canonical; caller must choose from matches
    expect(res.matches[0]?.address).toBe(USDC_ETH) // priority order is still preserved in matches
    expect(res.note).toMatch(/confirm/i)
  })

  it('fails closed when no trusted token matches (no guessing)', async () => {
    const res = await resolveToken(
      { chainId: 1, symbol: 'TOTALLYSCAM' },
      list([{ chainId: 1, address: USDC_ETH, symbol: 'USDC', decimals: 6, name: 'USD Coin' }]),
    )
    expect(res.found).toBe(false)
    expect(res.canonical).toBeNull()
    expect(res.matches).toEqual([])
    expect(res.note).toMatch(/confirm/i)
  })

  it('skips every poisoned list entry (bad address, wrong chain, native sentinel, insane decimals)', async () => {
    const res = await resolveToken(
      { chainId: 1, symbol: 'USDC' },
      list([
        { chainId: 1, address: 'not-an-address', symbol: 'USDC', decimals: 6, name: 'bad addr' },
        { chainId: 137, address: WETH_ETH, symbol: 'USDC', decimals: 6, name: 'wrong chain' },
        { chainId: 1, address: '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE', symbol: 'USDC', decimals: 18, name: 'native sentinel' },
        { chainId: 1, address: WETH_ETH, symbol: 'USDC', decimals: 999, name: 'insane decimals' },
        { chainId: 1, address: USDC_ETH, symbol: 'USDC', decimals: 6, name: 'USD Coin' }, // the only valid one
      ]),
    )
    expect(res.found).toBe(true)
    expect(res.matches).toHaveLength(1)
    expect(res.canonical?.address).toBe(USDC_ETH)
  })

  it('throws on an empty symbol', async () => {
    await expect(resolveToken({ chainId: 1, symbol: '   ' }, list([]))).rejects.toThrow(/non-empty/)
  })

  it('fails closed (not throws) when the token list is unreachable', async () => {
    const errMock = (async () => jsonResponse({}, 500)) as unknown as typeof fetch
    const res = await resolveToken({ chainId: 1, symbol: 'USDC' }, errMock)
    expect(res.found).toBe(false)
  })

  it('builds the upstream URL from a STATIC constant, never from the caller chainId (no SSRF)', async () => {
    let calledUrl = ''
    const spy = (async (url: string) => {
      calledUrl = String(url)
      return jsonResponse({ tokens: [] })
    }) as unknown as typeof fetch
    await resolveToken({ chainId: 137, symbol: 'USDC' }, spy)
    expect(calledUrl).toBe('https://swap.ophis.fi/token-lists/ophis.json')
  })

  const COINBASE_STOCKS_LIST_URL = 'https://swap.ophis.fi/token-lists/coinbase-tokenized-stocks.json'
  const AAPLC_BASE = '0xb200000000000000000000C2e324d24d7eEcd1fb'

  it('resolves tokens on the extra chains from the shipped Ophis list and keeps its URL aligned with the UI', async () => {
    const { readFileSync } = await import('node:fs')
    const { resolve } = await import('node:path')
    const url = 'https://swap.ophis.fi/token-lists/ophis.json'
    const frontendConst = readFileSync(resolve(__dirname, '../../frontend/libs/tokens/src/const/tokensLists.ts'), 'utf8')
    expect(frontendConst).toContain(`OPHIS_TOKENS_LIST_SOURCE = '${url}'`)
    const shipped = JSON.parse(readFileSync(resolve(__dirname, '../../frontend/apps/cowswap-frontend/public/token-lists/ophis.json'), 'utf8'))
    const calls: string[] = []
    const mock = (async (source: string) => {
      calls.push(String(source))
      return jsonResponse(String(source) === url ? shipped : { tokens: [] })
    }) as unknown as typeof fetch
    for (const [chainId, symbol] of [[10, 'USDC'], [4663, 'USDG'], [4663, 'WETH'], [4663, 'TINY']] as const) {
      const result = await resolveToken({ chainId, symbol }, mock)
      expect(result.found).toBe(true)
      expect(result.ambiguous).toBe(false)
      expect(result.canonical?.source).toBe(url)
    }
    expect(calls.some((source) => source.includes('files.cow.fi'))).toBe(false)
  })

  it('on Base consults the Ophis-hosted Coinbase stock list first, then the Ophis list (static URLs only)', async () => {
    const calledUrls: string[] = []
    const spy = (async (url: string) => {
      calledUrls.push(String(url))
      return jsonResponse({ tokens: [] })
    }) as unknown as typeof fetch
    await resolveToken({ chainId: 8453, symbol: 'AAPLc' }, spy)
    expect(calledUrls).toEqual([COINBASE_STOCKS_LIST_URL, 'https://swap.ophis.fi/token-lists/ophis.json'])
  })

  it('keeps the Coinbase stock list URL identical to the swap UI constant (cross-workspace drift guard)', async () => {
    const { readFileSync } = await import('node:fs')
    const { resolve } = await import('node:path')
    const frontendConst = readFileSync(
      resolve(__dirname, '../../frontend/libs/tokens/src/const/tokensLists.ts'),
      'utf8',
    )
    expect(frontendConst).toContain(`COINBASE_TOKENIZED_STOCKS_LIST_SOURCE = '${COINBASE_STOCKS_LIST_URL}'`)
  })

  it('resolves a Coinbase tokenized stock on Base from the Coinbase list (by exact symbol, checksummed)', async () => {
    const mock = (async (url: string) => {
      if (String(url) === COINBASE_STOCKS_LIST_URL) {
        return jsonResponse({
          tokens: [{ chainId: 8453, address: AAPLC_BASE.toLowerCase(), symbol: 'AAPLc', decimals: 8, name: 'Apple Inc.' }],
        })
      }
      if (String(url).includes('/token-lists/ophis.json')) return jsonResponse({ tokens: [] })
      throw new Error(`unexpected url ${url}`)
    }) as unknown as typeof fetch
    const res = await resolveToken({ chainId: 8453, symbol: 'aaplc' }, mock)
    expect(res.found).toBe(true)
    expect(res.ambiguous).toBe(false)
    expect(res.canonical?.address).toBe(AAPLC_BASE)
    expect(res.canonical?.decimals).toBe(8)
    expect(res.canonical?.source).toBe(COINBASE_STOCKS_LIST_URL)
  })

  it('fails closed on Base when the Coinbase stock list is unavailable, even if the Ophis list loads', async () => {
    const mock = (async (url: string) => {
      if (String(url) === COINBASE_STOCKS_LIST_URL) return jsonResponse({}, 503)
      if (String(url).includes('/token-lists/ophis.json')) return jsonResponse({ tokens: [] })
      throw new Error(`unexpected url ${url}`)
    }) as unknown as typeof fetch
    const res = await resolveToken({ chainId: 8453, symbol: 'AAPLc' }, mock)
    expect(res.found).toBe(false)
    expect(res.canonical).toBeNull()
    expect(res.note).toMatch(/temporarily unavailable/i)
  })

  it('consults the Ophis list first then the Optimism list (priority order, ambiguity across lists)', async () => {
    const opMock = (async (url: string) => {
      if (String(url).includes('optimism.tokenlist')) {
        return jsonResponse({ tokens: [{ chainId: 10, address: WETH_OP, symbol: 'WETH', decimals: 18, name: 'WETH (OP list)' }] })
      }
      if (String(url).includes('/token-lists/ophis.json')) {
        return jsonResponse({ tokens: [{ chainId: 10, address: USDC_OP, symbol: 'WETH', decimals: 18, name: 'WETH (Ophis list)' }] })
      }
      throw new Error(`unexpected url ${url}`)
    }) as unknown as typeof fetch
    const res = await resolveToken({ chainId: 10, symbol: 'WETH' }, opMock)
    expect(res.ambiguous).toBe(true)
    expect(res.canonical).toBeNull() // ambiguous across lists -> fail-closed, no single canonical
    expect(res.matches).toHaveLength(2)
    expect(res.matches[0]?.address).toBe(USDC_OP) // Ophis is priority-1, but ambiguity still fails closed
  })

  it('chain 10: fails closed if the Optimism supplemental list is unavailable', async () => {
    const mock = (async (url: string) => {
      if (String(url).includes('optimism.tokenlist')) return jsonResponse({}, 503) // OP list down
      if (String(url).includes('/token-lists/ophis.json')) {
        return jsonResponse({ tokens: [{ chainId: 10, address: USDC_OP, symbol: 'WETH', decimals: 18, name: 'WETH (Ophis)' }] })
      }
      throw new Error(`unexpected url ${url}`)
    }) as unknown as typeof fetch
    const res = await resolveToken({ chainId: 10, symbol: 'WETH' }, mock)
    expect(res.found).toBe(false) // must NOT present the lower-priority Ophis match as canonical
    expect(res.canonical).toBeNull()
    expect(res.note).toMatch(/unavailable/i)
  })

  it('chain 10: fails closed if the Ophis list is unavailable (ambiguity it holds is unknown)', async () => {
    const mock = (async (url: string) => {
      if (String(url).includes('optimism.tokenlist')) {
        return jsonResponse({ tokens: [{ chainId: 10, address: WETH_OP, symbol: 'WETH', decimals: 18, name: 'WETH (OP)' }] })
      }
      if (String(url).includes('/token-lists/ophis.json')) return jsonResponse({}, 500) // Ophis down
      throw new Error(`unexpected url ${url}`)
    }) as unknown as typeof fetch
    const res = await resolveToken({ chainId: 10, symbol: 'WETH' }, mock)
    expect(res.found).toBe(false) // must NOT claim a non-ambiguous canonical from a partial view
  })

  it('skips null / primitive list entries without crashing', async () => {
    const res = await resolveToken(
      { chainId: 1, symbol: 'USDC' },
      list([null, 'a string', 42, { chainId: 1, address: USDC_ETH, symbol: 'USDC', decimals: 6, name: 'USD Coin' }]),
    )
    expect(res.found).toBe(true)
    expect(res.matches).toHaveLength(1)
    expect(res.canonical?.address).toBe(USDC_ETH)
  })

  it('excludes the OP-stack legacy OVM_ETH placeholder (chain 10 "ETH" is not tradeable)', async () => {
    const OVM_ETH = '0xDeadDeAddeAddEAddeadDEaDDEAdDeaDDeAD0000'
    const mock = (async (url: string) => {
      if (String(url).includes('optimism.tokenlist')) {
        return jsonResponse({ tokens: [{ chainId: 10, address: OVM_ETH, symbol: 'ETH', decimals: 18, name: 'Ether' }] })
      }
      if (String(url).includes('/token-lists/ophis.json')) return jsonResponse({ tokens: [] })
      throw new Error(`unexpected url ${url}`)
    }) as unknown as typeof fetch
    const res = await resolveToken({ chainId: 10, symbol: 'ETH' }, mock)
    expect(res.found).toBe(false) // OVM_ETH filtered; the agent resolves WETH for native ETH
  })

  it('does not reintroduce the audited stale entries through supplemental lists', async () => {
    for (const [chainId, address, symbol] of [
      [1, '0x7751E2F4b8ae93EF6B79d86419d42FE3295A4559', 'wUSDL'],
      [1, '0xCb327b99fF831bF8223cCEd12B1338FF3aA322Ff', 'bsdETH'],
      [10, '0xe7BC9b3A936F122f08AAC3b1fac3C3eC29A78874', 'ECO'],
    ] as const) {
      const result = await resolveToken(
        { chainId, symbol },
        list([{ chainId, address, symbol, name: symbol, decimals: 18 }]),
      )
      expect(result.found).toBe(false)
    }
  })

  it('treats a malformed list (no tokens array) as unavailable, not as empty', async () => {
    const mock = (async () => jsonResponse({ notTokens: [] })) as unknown as typeof fetch
    const res = await resolveToken({ chainId: 1, symbol: 'USDC' }, mock)
    expect(res.found).toBe(false)
    expect(res.note).toMatch(/unavailable/i)
  })

  it('rejects a mixed-case bad-checksum address (strict EIP-55, no silent re-checksum)', async () => {
    // USDC_ETH with one nibble case wrongly flipped: a valid hex address but an
    // invalid EIP-55 checksum. viem isAddress (strict) must reject it before getAddress.
    const badChecksum = '0xA0B86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
    const res = await resolveToken(
      { chainId: 1, symbol: 'USDC' },
      list([{ chainId: 1, address: badChecksum, symbol: 'USDC', decimals: 6, name: 'wrong checksum' }]),
    )
    expect(res.found).toBe(false)
  })

  it('returns found:false for an unknown positive chain (graceful, fail-closed)', async () => {
    const res = await resolveToken(
      { chainId: 123456, symbol: 'USDC' },
      list([{ chainId: 1, address: USDC_ETH, symbol: 'USDC', decimals: 6, name: 'USD Coin' }]),
    )
    expect(res.found).toBe(false)
  })

  it('fails closed on an oversized list even with a valid match before the cap (no truncated view)', async () => {
    // 200_001 entries (> MAX_LIST_TOKENS): a single object reference filled many times.
    // Even though every entry is a valid USDC match, an oversized source is incomplete,
    // so the result must be found:false rather than a canonical from a truncated view.
    const huge = new Array(200_001).fill({ chainId: 1, address: USDC_ETH, symbol: 'USDC', decimals: 6, name: 'USD Coin' })
    const res = await resolveToken({ chainId: 1, symbol: 'USDC' }, list(huge))
    expect(res.found).toBe(false)
    expect(res.note).toMatch(/unavailable/i)
  })

  it('throws on an invalid chainId (zero or non-integer)', async () => {
    await expect(resolveToken({ chainId: 0, symbol: 'USDC' }, list([]))).rejects.toThrow(/invalid chainId/)
    await expect(resolveToken({ chainId: 1.5, symbol: 'USDC' }, list([]))).rejects.toThrow(/invalid chainId/)
  })
})

describe('getIntegratorEarnings (keyless indexer caller)', () => {
  // Capture the URL the caller hits and return a canned earnings payload.
  function captureFetch(payload: unknown, status = 200) {
    let url: string | undefined
    const fetchImpl = (async (u: string) => {
      url = u
      return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } })
    }) as unknown as typeof fetch
    return { fetchImpl, url: () => url }
  }

  it('lowercases the appCode and hits GET /earnings/:appCode, returning the indexer payload', async () => {
    const cap = captureFetch({ ok: true, appCode: 'acme-dapp', disclaimer: 'x', routedVolumeUsd: { total: 0 } })
    const res = await getIntegratorEarnings('Acme-Dapp', cap.fetchImpl)
    expect(cap.url()).toBe('https://rebates.ophis.fi/earnings/acme-dapp')
    expect(res.appCode).toBe('acme-dapp')
    expect((res.earnings as { appCode: string }).appCode).toBe('acme-dapp')
  })

  it('wraps a non-200 indexer response in an { error } payload rather than throwing', async () => {
    const cap = captureFetch({}, 503)
    const res = await getIntegratorEarnings('acme-dapp', cap.fetchImpl)
    expect((res.earnings as { error: string }).error).toContain('503')
  })

  it('rejects a malformed appCode before any network call', async () => {
    let called = false
    const fetchImpl = (async () => {
      called = true
      return new Response('{}', { status: 200 })
    }) as unknown as typeof fetch
    await expect(getIntegratorEarnings('ab', fetchImpl)).rejects.toThrow(/appCode/)
    expect(called).toBe(false)
  })
})
