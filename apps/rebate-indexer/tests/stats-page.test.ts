import { SUPPORTED_CHAIN_IDS } from '../src/cow/client.js';
import { describe, it, expect } from 'vitest';
import { renderStatsPage, ACTIVE_PRODUCTION_CHAIN_IDS, PRODUCTION_CHAIN_IDS, EXECUTION_FACTS, type PublicStats } from '../src/stats-page.js';

const sample: PublicStats = {
  totalVolumeUsd: 1234567.89,
  totalTrades: 4321,
  distinctTraders: 210,
  chainsActive: 3,
  byChain: [
    { chainId: 10, volumeUsd: 1000000, trades: 4000 },
    { chainId: 8453, volumeUsd: 234567.89, trades: 300 },
    { chainId: 1, volumeUsd: 0, trades: 21 },
  ],
  generatedAt: '2026-06-21T15:00:00.000Z',
  dataAsOf: '2026-06-21T14:58:00.000Z',
  dataFresh: true,
  dataStatus: 'fresh',
  dataStaleReason: null,
};

describe('renderStatsPage', () => {
  it('filters the chain table to Solana and retains the lifetime totals', () => {
    const html = renderStatsPage({
      ...sample, byChain: [...sample.byChain, { chainId: -1, trades: 6, volumeUsd: 14.200796 }],
    }, new URLSearchParams('chain=solana'));
    const table = html.split('<tbody>')[1]?.split('</tbody>')[0];
    expect(table).toContain('Solana</span></th><td class="num">$14.20');
    expect(table).not.toContain('Ethereum');
    expect(html).toContain('value="solana" selected');
    expect(html).toContain('$1,234,568');
  });

  it('renders the cumulative totals + per-chain rows with mapped chain names', () => {
    const html = renderStatsPage(sample);
    expect(html).toContain('$1,234,568'); // volume settled (rounded, thousands separators)
    expect(html).toContain('4,321'); // trades
    expect(html).toContain('210'); // traders
    expect(html).toContain('Optimism');
    expect(html).toContain('Base');
    expect(html).toContain('Ethereum');
    expect(html).toContain('Published 2026-06-21 14:58 UTC');
  });

  it('shows actual chain coverage separately from a newer publication', () => {
    const html = renderStatsPage({ ...sample, dataFresh: false, dataStatus: 'degraded', dataStaleReason: 'ingestion_incomplete', dataSources: [
      { chainId: 10, status: 'stale', lastSuccessAt: sample.dataAsOf, coveredThrough: '2026-06-21T13:00:00.000Z', scannedThrough: null, unresolvedOrders: 0, pendingWallets: 0, incompleteSources: [], failedWallets: 0, unpricedTrades: 0 },
      { chainId: 8453, status: 'unavailable', lastSuccessAt: null, coveredThrough: null, scannedThrough: null, unresolvedOrders: 0, pendingWallets: 0, incompleteSources: [], failedWallets: 1, unpricedTrades: 0 },
      { chainId: 1, status: 'partial', lastSuccessAt: sample.dataAsOf, coveredThrough: null, scannedThrough: '2026-06-21T14:00:00Z', unresolvedOrders: 2, pendingWallets: 0, incompleteSources: [], failedWallets: 0, unpricedTrades: 0 },
    ] });
    const table = html.slice(html.indexOf('<tbody>'), html.indexOf('</tbody>'));
    expect(html).toContain('Data through');
    expect(table).toContain('2026-06-21 13:00 UTC · Delayed');
    expect(table).toContain('Unavailable');
    expect(table).toContain('Coverage pending · Partial · 2 unresolved orders · Scanned through 2026-06-21 14:00 UTC');
    expect(table).toContain('First scan pending');
    expect(table).not.toContain('2026-06-21 14:58 UTC');
    expect(html).toContain('Published 2026-06-21 14:58 UTC');
    expect(html).toContain('Updates continue for available chains. Last published at 2026-06-21 14:58 UTC.');
    expect(html).not.toMatch(/Optimism: stale|Base: unavailable/);
  });

  it('labels scan progress when the only outstanding orders are excluded from dashboard alerts', () => {
    const html = renderStatsPage({ ...sample, byChain: [{ chainId: 57073, volumeUsd: 55, trades: 7 }], dataSources: [
      { chainId: 57073, status: 'fresh', lastSuccessAt: sample.dataAsOf, coveredThrough: '2026-06-20T13:00:00Z',
        scannedThrough: '2026-06-21T14:00:00Z', unresolvedOrders: 0, excludedOrders: 2, pendingWallets: 0,
        incompleteSources: [], failedWallets: 0, unpricedTrades: 0 },
    ] });
    expect(html).toContain('Scanned through 2026-06-21 14:00 UTC');
    expect(html).not.toMatch(/2026-06-20|Partial|unresolved order|Some chain data is incomplete/);
  });

  it.each([[130, 'Unichain'], [59144, 'Linea']] as const)('retains historical volume and labels chain %i retired', (chainId, name) => {
    const html = renderStatsPage({ ...sample, byChain: [{ chainId, volumeUsd: 55.57, trades: 7 }] });
    const table = html.slice(html.indexOf('<tbody>'), html.indexOf('</tbody>'));
    expect(table).toContain(name);
    expect(table).toMatch(/55\.57.*>7<.*Retired/);
  });

  it('filters each column, sorts numerically, and leaves lifetime totals unchanged', () => {
    const html = renderStatsPage(sample, new URLSearchParams('minVolume=1&maxVolume=1000000&minTrades=100&maxTrades=4000&sort=volume-asc'));
    const table = html.slice(html.indexOf('<tbody>'), html.indexOf('</tbody>'));
    expect(table.indexOf('Base')).toBeLessThan(table.indexOf('Optimism'));
    expect(table).not.toContain('Ethereum');
    expect(html).toContain('$1,234,568');
    expect(html).toContain('aria-sort="ascending"');
    expect(html).toContain('Showing 2 of 3 chains');
    const byChain = renderStatsPage(sample, new URLSearchParams('chain=1'));
    expect(byChain.slice(byChain.indexOf('<tbody>'), byChain.indexOf('</tbody>'))).toContain('Ethereum');
    expect(byChain).toContain('Showing 1 of 3 chains');
    expect(renderStatsPage(sample, new URLSearchParams('minTrades=99999'))).toContain('No chains match these filters.');
  });

  it('uses fixed brand icons and normalizes untrusted filter values without scripts', () => {
    const html = renderStatsPage(sample, new URLSearchParams('chain=bad&minVolume=Infinity&maxVolume=-1&sort=%22%3E%3Cscript%3E'));
    expect(html).toContain('Showing 3 of 3 chains');
    expect(html).toContain('/chain-icons/1');
    expect(html).toContain('method="get" action="/stats#chains"');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('Infinity');
  });

  it('shows a placeholder when no volume is indexed yet', () => {
    expect(renderStatsPage({ ...sample, byChain: [] })).toContain('No settled volume indexed yet');
  });

  it('warns visibly when the public snapshot is stale', () => {
    const html = renderStatsPage({
      ...sample,
      dataFresh: false,
      dataStatus: 'degraded',
      dataStaleReason: 'refresh_overdue',
    });
    expect(html).toContain('Data refresh delayed.');
    expect(html).toContain('last successful publication at 2026-06-21 14:58 UTC');
  });

  it('does not present response generation time as publication time before the first refresh', () => {
    const html = renderStatsPage({
      ...sample,
      dataAsOf: null,
      dataFresh: false,
      dataStatus: 'degraded',
      dataStaleReason: 'never_refreshed',
    });
    expect(html).toContain('Data publication time unavailable');
    expect(html).not.toContain('Data as of 2026-06-21 15:00 UTC');
  });

  it('maps an unknown chain id to a generic label', () => {
    expect(renderStatsPage({ ...sample, byChain: [{ chainId: 99999, volumeUsd: 5, trades: 1 }] })).toContain('Chain 99999');
  });

  it('contains no em-dash (brand rule for served content)', () => {
    expect(renderStatsPage(sample)).not.toContain('—');
  });

  it('is pure ASCII apart from that check (self-contained strict-CSP page)', () => {
    // eslint-disable-next-line no-control-regex
    expect(renderStatsPage(sample)).toMatch(/^[\x00-\x7F]*$/);
  });

  it('leads with the execution model, then per-chain table, then indexed totals, then docs links', () => {
    const html = renderStatsPage(sample);
    const hero = html.indexOf('Batch-auction MEV mitigation');
    const byChain = html.indexOf('Settled volume by chain');
    const lifetime = html.indexOf('Lifetime indexed volume, cumulative');
    const docs = html.indexOf('https://docs.ophis.fi/fees');
    expect(hero).toBeGreaterThan(-1);
    expect(byChain).toBeGreaterThan(hero);
    expect(lifetime).toBeGreaterThan(byChain);
    expect(docs).toBeGreaterThan(lifetime);
  });

  it('scopes execution claims to batch swaps and explains route-dependent risks', () => {
    const html = renderStatsPage(sample);
    expect(html).toContain('Batch-auction MEV mitigation');
    expect(html).toContain('Signed order limits');
    expect(html).toContain('Offchain signing, route-dependent gas');
    expect(html).toContain('Configured routing lanes');
    expect(html).toContain('Settlement transactions can still be public');
    expect(html).toContain('not an absolute guarantee');
    expect(html).toContain('native-token deposits, onchain cancellation, bridges and recovery can require gas');
    expect(html).toContain('Ophis operates its own orderbooks and routing lanes on Robinhood Chain, Optimism, and Arc');
    expect(html).toContain('These lanes share one operator');
    expect(html).not.toContain('Arc is Ophis-operated but not yet indexed here');
    expect(html).not.toContain('On Unichain, 8 aggregator solvers');
  });

  it('keeps fee details on the linked fees page', () => {
    const html = renderStatsPage(sample);
    expect(html).not.toContain('Where the price improvement goes');
    expect(html).not.toContain('The Ophis fee on every supported chain');
    expect(html).toContain('https://docs.ophis.fi/fees');
  });

  it('includes Arc reporting without promising exhaustive history for every route', () => {
    const html = renderStatsPage(sample);
    expect(html).toContain('This report covers historical records from 14 EVM networks, including retired Unichain');
    expect(html).not.toContain('Arc activity is not yet included');
    expect(html).toContain('A missing chain row does not prove there was no activity');
    expect(html).toContain('A recent publication time does not establish complete coverage');
    expect(html).toContain('Chains with indexed trades');
    expect(html).toContain('<option value="5042"');
    expect(html).not.toContain('guarantees below hold for every single trade');
    expect(html).not.toContain('refreshed continuously');
    expect(html).not.toContain('no native gas token is needed');
    expect(html).toContain('Arc uses the same capped backend improvement policy for in-market orders');
    expect(html).not.toContain('base-only configuration');
  });

  it('links the fee model and comparison docs in the footer', () => {
    const html = renderStatsPage(sample);
    expect(html).toContain('https://docs.ophis.fi/fees');
    expect(html).toContain('https://docs.ophis.fi/comparison');
  });

  it('never leaks current-cycle 30d volume or payout timing (admin-only signals)', () => {
    const html = renderStatsPage(sample);
    expect(html).not.toMatch(/30[ -]?d/i);
    expect(html).not.toMatch(/payout/i);
    expect(html).not.toMatch(/rolling 30/i);
  });
});

describe('EXECUTION_FACTS (static execution-model facts on the public JSON)', () => {
  it('matches the sovereign driver configs', () => {
    // Counts mirror the active sovereign driver configs.
    expect(EXECUTION_FACTS.solverCompetition.sovereignChains).toEqual([
      { chainId: 10, solvers: 11 },
      { chainId: 4663, solvers: 6 },
      { chainId: 5042, solvers: 5 },
    ]);
  });

  it('describes the settlement model and improvement split as static facts only', () => {
    expect(EXECUTION_FACTS.mevProtection).toBe('batch-auction');
    expect(EXECUTION_FACTS.settlementModel).toBe('intent, uniform clearing price');
    expect(EXECUTION_FACTS.solverCompetition.hostedChains).toBe('CoW Protocol solver network');
    expect(EXECUTION_FACTS.improvementSplit.sovereign).toContain('On in-market orders on Optimism, Robinhood Chain and Arc, Ophis retains 80%');
    expect(EXECUTION_FACTS.improvementSplit.sovereign).toContain('Arc uses the same capped backend improvement policy for in-market orders');
    expect(EXECUTION_FACTS.improvementSplit.hosted).toBe('The same Ophis capped capture applies, plus CoW Protocol quote-improvement fees upstream');
  });
});

describe('PRODUCTION_CHAIN_IDS (public /stats allow-list)', () => {
  it('uses the fetcher’s supported production chains for live coverage', () => {
    expect(new Set(ACTIVE_PRODUCTION_CHAIN_IDS)).toEqual(new Set(SUPPORTED_CHAIN_IDS.filter(id => id !== 11155111)));
  });

  it('retains retired Unichain and Linea in historical mainnet reporting', () => {
    expect([...PRODUCTION_CHAIN_IDS].sort((a, b) => a - b)).toEqual([
      1, 10, 56, 100, 130, 137, 4663, 5042, 8453, 9745, 42161, 43114, 57073, 59144,
    ]);
  });

  it('excludes testnets (Sepolia 11155111) so dust never reaches the public surface', () => {
    expect(PRODUCTION_CHAIN_IDS).not.toContain(11155111);
  });
});
