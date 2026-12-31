#!/usr/bin/env node

import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const readJson = (path) => JSON.parse(read(path));

const chains = [
  ['Ethereum', 1, 'SupportedChainId.MAINNET'],
  ['Optimism', 10, 'AdditionalTargetChainId.OPTIMISM'],
  ['BNB', 56, 'SupportedChainId.BNB'],
  ['Gnosis', 100, 'SupportedChainId.GNOSIS_CHAIN'],
  ['Polygon', 137, 'SupportedChainId.POLYGON'],
  ['Robinhood Chain', 4663, '4663 as unknown as SupportedChainId'],
  ['Arc', 5042, 'arc: 5042'],
  ['Base', 8453, 'SupportedChainId.BASE'],
  ['Plasma', 9745, 'SupportedChainId.PLASMA'],
  ['Arbitrum', 42161, 'SupportedChainId.ARBITRUM_ONE'],
  ['Avalanche', 43114, 'SupportedChainId.AVALANCHE'],
  ['Ink', 57073, 'SupportedChainId.INK'],
  ['Linea', 59144, 'SupportedChainId.LINEA'],
];

const selectorEntries = [
  '...ARC_ENABLED_CHAIN_IDS',
  'SupportedChainId.MAINNET',
  'SupportedChainId.BNB',
  'SupportedChainId.BASE',
  'SupportedChainId.ARBITRUM_ONE',
  'SupportedChainId.POLYGON',
  'SupportedChainId.AVALANCHE',
  'SupportedChainId.LINEA',
  'SupportedChainId.PLASMA',
  'SupportedChainId.INK',
  'SupportedChainId.GNOSIS_CHAIN',
  'AdditionalTargetChainId.OPTIMISM as unknown as SupportedChainId',
  '4663 as unknown as SupportedChainId',
  '...HYPEREVM_ENABLED_CHAIN_IDS',
];

const sovereign = [
  {
    name: 'Optimism',
    chainId: 10,
    orderbook: 'https://optimism-mainnet.ophis.fi',
    settlement: '0x310784c7FCE12d578dA6f53460777bAc9718B859',
  },
  {
    name: 'Robinhood Chain',
    chainId: 4663,
    orderbook: 'https://robinhood-mainnet.ophis.fi',
    settlement: '0x886d9fd312F442C4E1f3cdeAE7b4AB73493e57cD',
  },
  {
    name: 'Arc',
    chainId: 5042,
    orderbook: 'https://arc-mainnet.ophis.fi',
    settlement: '0x78799F98276efba1EdeeD32eae03a3fd8Cdfec3A',
  },
];

const sdkConfig = read('packages/sdk/src/config.ts');
const sdkDomain = read('packages/sdk/src/domain.ts');
const sdkOrderbook = read('packages/sdk/src/orderbook.ts');
const sdkFees = read('packages/sdk/src/partner-fee.ts');
const chainInfo = read('apps/frontend/libs/common-const/src/chainInfo.ts');
const gettingStarted = read('apps/docs-ophis/docs/getting-started.md');
const agentPolicies = read('apps/docs-ophis/docs/agent-wallet-policies.md');
const faq = read('apps/docs-ophis/docs/faq.mdx');
const aiAgents = read('apps/docs-ophis/docs/ai-agents.md');
const mcpPackage = readJson('apps/mcp-server/package.json');
const sdkPackage = readJson('packages/sdk/package.json');
const agentSkillsPackage = readJson('packages/agent-skills/package.json');
const adapterPackages = [
  readJson('packages/agent-swap/package.json'),
  readJson('packages/agentkit-ophis/package.json'),
  readJson('packages/plugin-goat/package.json'),
  readJson('packages/plugin-elizaos/package.json'),
];

const selectorMatch = chainInfo.match(/export const SORTED_CHAIN_IDS:[^=]+=\s*\[([\s\S]*?)\n\]/);
assert.ok(selectorMatch, 'could not parse canonical SORTED_CHAIN_IDS');
const selectorIds = selectorMatch[1]
  .split('\n')
  .map((line) =>
    line
      .replace(/\/\/.*$/, '')
      .trim()
      .replace(/,$/, ''),
  )
  .filter(Boolean);
assert.deepEqual(
  selectorIds,
  selectorEntries,
  'network selector must retain the shared networks and the conditional HyperEVM market',
);

for (const [name, chainId, configKey] of chains) {
  assert.ok(
    `${sdkConfig}\n${chainInfo}`.includes(configKey),
    `${name} (${chainId}) is missing from canonical application chain configuration`,
  );
  assert.ok(
    `${gettingStarted}\n${faq}`.includes(name),
    `${name} is missing from public supported-chain documentation`,
  );
}

const feeChainMatch = sdkFees.match(/const FEE_CHAIN_IDS = \[([\s\S]*?)\] as const/);
assert.ok(feeChainMatch, 'could not parse SDK fee-chain coverage used by MCP list_chains');
const feeChainIds = feeChainMatch[1].replace(/\/\/[^\n]*/g, '').match(/\d+/g).map(Number);
const expectedSdkIds = [...chains.map(([, id]) => id), 11155111].sort((a, b) => a - b);
assert.deepEqual(feeChainIds.sort((a, b) => a - b), expectedSdkIds, 'SDK/MCP mainnet coverage drift');
const orderbookIds = [...sdkOrderbook.matchAll(/^  (\d+): 'https:\/\//gm)].map((match) => Number(match[1]));
assert.deepEqual(orderbookIds.sort((a, b) => a - b), expectedSdkIds, 'SDK orderbook coverage drift');

// Source coverage must not be attributed to older published packages that still map chain 130.
const sdkCoverage = /SDK source[^\d.;\n]*\b13 EVM mainnets\b[^.;\n]*including Arc/;
assert.doesNotMatch(
  'SDK source: 13 EVM mainnets, excluding Arc\nVault builder: 13 EVM mainnets, including Arc',
  sdkCoverage,
  'SDK coverage guard must not borrow coverage from another table row',
);
assert.doesNotMatch(
  'SDK source: 13 EVM mainnets; Vault builder: 13 EVM mainnets, including Arc',
  sdkCoverage,
  'SDK coverage guard must not borrow coverage from a later statement',
);
for (const path of [
  'apps/docs-ophis/docs/networks-assets.md',
  'apps/docs-ophis/docs/comparison.md',
  'apps/docs-ophis/docs/agent-swap-comparison.md',
  'apps/docs-ophis/docs/faq.mdx',
  'apps/docs-ophis/static/llms.txt',
]) {
  const doc = read(path);
  assert.match(
    doc,
    sdkCoverage,
    `${path}: current SDK source/MCP coverage must include Arc`,
  );
  assert.doesNotMatch(doc, /(?:exclude|excluding) Arc[.;|\n]/, `${path}: stale SDK/MCP Arc exclusion`);
}
assert.match(aiAgents, /"arc": 5042/, 'Python intent helper must resolve Arc');
const partners = read('apps/docs-ophis/docs/partners.md');
assert.match(partners, /arc-mainnet\.ophis\.fi/, 'partner guide must document the Arc host');
assert.match(partners, /0x78799F98276efba1EdeeD32eae03a3fd8Cdfec3A/, 'partner guide must document the Arc domain');
assert.match(partners, /buildOphisReferrerMetadata\('your-code', chainId\)/,
  'partner referral example must include Arc attribution and pass chain context');
assert.doesNotMatch(partners, /referralCode: chainId === 5042 \? undefined/,
  'high-level partner example must not suppress Arc referrals');
assert.doesNotMatch(partners, /Arc is app-only|Arc is app-supported but not yet/, 'stale Arc SDK exclusion in partner guide');

const integrationDocPaths = [
  'README.md',
  ...readdirSync(new URL('../apps/docs-ophis/docs/', import.meta.url))
    .filter((name) => /\.mdx?$/.test(name)).map((name) => `apps/docs-ophis/docs/${name}`),
  ...readdirSync(new URL('../packages/', import.meta.url))
    .map((name) => `packages/${name}/README.md`)
    .filter((path) => existsSync(new URL(`../${path}`, import.meta.url))),
];
const staleArcRebate = /Arc[^.]{0,160}(?:not (?:yet )?(?:indexed|ingested|eligible|covered by rebate indexing)|no (?:[\w/-]+ ){0,5}rebates|no rebate indexing|no referral accrual|excluded from rebate indexing|do not accrue referral)|indexed chains,? excluding Arc|no backend improvement capture or (?:rebate indexing|referral\/volume-tier rebates)|omit referral codes (?:from|for) Arc|referralCode: [^,;]{0,80}=== 5042 \? undefined/i;
for (const stale of [
  'Arc earns no referral or volume-tier rebates', 'Arc is not yet eligible',
  'Arc earns no rebates', 'indexed chains, excluding Arc',
  'Arc is not yet covered by rebate indexing',
  'no backend improvement capture or referral/volume-tier rebates',
  'referralCode: wallet.getChainId() === 5042 ? undefined : code',
]) assert.match(stale, staleArcRebate, `Arc exclusion guard misses: ${stale}`);
for (const path of integrationDocPaths) {
  assert.doesNotMatch(read(path).replace(/\s+/g, ' '), staleArcRebate,
    `${path}: stale Arc rebate/referral exclusion`);
}

const landingSource = 'apps/frontend/apps/ophis-landing/src/';
const publicSitePaths = [
  ...readdirSync(new URL(`../${landingSource}`, import.meta.url), { recursive: true })
    .filter((path) => /\.(?:astro|md|mdx)$/.test(path))
    .map((path) => `${landingSource}${path}`),
  'apps/frontend/apps/ophis-landing/public/apis.json',
  'apps/frontend/apps/ophis-landing/public/llms.txt',
  'apps/frontend/apps/ophis-landing/public/.well-known/ai-plugin.json',
  'apps/frontend/apps/ophis-landing/public/.well-known/agent-skills/ophis/SKILL.md',
  'apps/frontend/apps/ophis-landing/public/.well-known/agent-skills/swap-via-ophis/SKILL.md',
  'apps/frontend/apps/cowswap-frontend/public/llms.txt',
  'apps/frontend/apps/cowswap-frontend/public/business/index.html',
  'apps/frontend/apps/cowswap-frontend/index.html',
  'apps/frontend/apps/cowswap-frontend/src/pages/About/index.tsx',
  'apps/frontend/apps/cowswap-frontend/src/ophis/components/OphisFooter.tsx',
  'apps/frontend/apps/explorer/public/llms.txt',
  'apps/frontend/apps/explorer/index.html',
  'apps/mcp-server/README.md',
  'README.md',
];
const staleArcIntegration = /(?:mappings (?:currently )?exclude Arc|supported chains excluding Arc|Arc \(5042\) is not\.|not in the published SDK\/MCP mappings|Arc[^.]*?(?:absent from|excluded from|not yet included in)[^.]*?published SDK\/MCP)/;
assert.match(
  'Arc is also Ophis-operated in the swap app, but is excluded from this pinned execution policy and the published SDK/MCP mappings.',
  staleArcIntegration,
  'Arc integration guard must catch the umbrella skill exclusion',
);
for (const path of publicSitePaths) {
  const source = read(path);
  // Dated blog posts can quote historical counts, as in the landing count gate.
  if (!path.includes('/src/content/')) {
    assert.doesNotMatch(source, /\b14 (?:supported )?EVM (?:chains|networks)\b|14 mainnets \+ Sepolia/, `${path}: stale network count`);
  }
  assert.doesNotMatch(source.replace(/\s+/g, ' '),
    staleArcIntegration,
    `${path}: stale Arc integration exclusion`);
}

for (const path of publicSitePaths) {
  assert.doesNotMatch(read(path).replace(/\s+/g, ' '), staleArcRebate,
    `${path}: stale Arc rebate/referral exclusion`);
}
for (const path of [
  'apps/frontend/apps/ophis-landing/public/.well-known/agent-skills/swap-via-ophis/SKILL.md',
  'apps/frontend/apps/ophis-landing/public/.well-known/ai-plugin.json',
  'apps/frontend/apps/ophis-landing/public/llms.txt',
  'apps/frontend/apps/ophis-landing/src/content/blog/let-an-ai-agent-swap-tokens.md',
]) assert.match(read(path), /MCP clients pass `?referrerCode`? to\s+`?build_order`?/,
  `${path}: MCP guidance must explain its own referral parameter`);

assert.match(faq, /13 EVM chains/, 'FAQ must state the canonical 13-EVM-chain count');
for (const mode of ['local', 'release']) {
  assert.match(read(`infra/arc-mainnet/${mode}/render.py`),
    /\[\[fee-policies\.policies\]\]\nkind\.price-improvement = \{\{ factor = 0\.80, max-volume-factor = 0\.0099 \}\}\norder-class = "market"/,
    `Arc ${mode} must retain the standard operated-chain market-order policy`);
}
const staleArcImprovement = /Arc currently (?:charges only|has no|differs)|(?:current Arc|Arc's current) release exception|Except on Arc|capture except on Arc|Arc[^.]{0,80}without backend improvement/i;
assert.match('Arc currently differs', staleArcImprovement);
for (const path of [...integrationDocPaths, ...publicSitePaths]) {
  assert.doesNotMatch(read(path).replace(/\s+/g, ' '), staleArcImprovement,
    `${path}: stale Arc price-improvement exclusion`);
}
assert.match(read('apps/frontend/libs/common-const/src/arc.const.ts'), /ARC_CHAIN_ID = 5042 as SupportedChainId/);
assert.match(gettingStarted, /Arc is available in the swap app \(chain ID 5042\)/);
assert.match(
  gettingStarted,
  /Robinhood Chain, and Arc/,
  'getting-started chain list is incomplete',
);

for (const chain of sovereign) {
  assert.ok(sdkOrderbook.includes(chain.orderbook), `${chain.name} orderbook drift`);
  assert.ok(
    sdkDomain.includes(chain.settlement),
    `${chain.name} settlement is missing from @ophis/sdk`,
  );
  assert.ok(
    agentPolicies.includes(chain.settlement),
    `${chain.name} settlement drifted in wallet-policy docs`,
  );
  assert.ok(
    aiAgents.includes(new URL(chain.orderbook).host) && aiAgents.includes(String(chain.chainId)),
    `${chain.name} host and chain ID must be documented for manual integrations`,
  );
}

const adapterVersions = new Set(adapterPackages.map(({ version }) => version));
assert.equal(adapterVersions.size, 1, 'the four npm adapters must share one release version');
const adapterVersion = adapterPackages[0].version;
const documentedAdapterVersions = aiAgents.split('\n').flatMap((line) => {
  const row = line.match(
    /^\| \[`(@ophis\/[^`]+)`\]\(https:\/\/www\.npmjs\.com\/package\/\1\)\s*\| v(\d+\.\d+\.\d+)\s*\|/,
  );
  return row ? [{ name: row[1], version: row[2] }] : [];
});

assert.equal(
  documentedAdapterVersions.length,
  adapterPackages.length,
  'AI-agent docs must contain exactly one versioned table row for every npm adapter',
);
for (const adapterPackage of adapterPackages) {
  const documentedRows = documentedAdapterVersions.filter(
    ({ name }) => name === adapterPackage.name,
  );
  assert.equal(
    documentedRows.length,
    1,
    `AI-agent docs must contain exactly one table row for ${adapterPackage.name}`,
  );
  assert.equal(
    documentedRows[0].version,
    adapterPackage.version,
    `AI-agent docs table version for ${adapterPackage.name} drifted from its manifest`,
  );
}

assert.ok(
  aiAgents.includes(`current server release is **v${mcpPackage.version}**`),
  'AI-agent docs MCP version drifted from its package',
);
assert.ok(
  aiAgents.includes(`published on npm (v${sdkPackage.version}, public)`),
  'AI-agent docs SDK version drifted from its package',
);
assert.ok(
  aiAgents.includes(`The v${adapterVersion} adapter family`),
  'AI-agent docs adapter version drifted from its packages',
);
assert.ok(
  aiAgents.includes(`v${agentSkillsPackage.version} for runtimes`),
  'AI-agent docs agent-skills version drifted from its package',
);
assert.match(
  aiAgents,
  /SWAP_APP = "https:\/\/swap\.ophis\.fi"[\s\S]*return f"\{SWAP_APP\}\/\#\//,
  'AI-agent Python helper must build deep links on swap.ophis.fi',
);
assert.doesNotMatch(
  aiAgents,
  /return f"\{OPHIS\}\/\#\//,
  'AI-agent Python helper must not build deep links on the API origin',
);
assert.ok(
  aiAgents.includes('receiver unconditionally pinned to the owner'),
  'AI-agent MCP docs must describe build_order receiver pinning as unconditional',
);
assert.match(
  aiAgents,
  /50% capped at 20 bps for stable pairs, versus 80%[\s\S]*capped at 99 bps for volatile pairs/,
  'AI-agent docs fee policy drifted from the current stable/volatile improvement caps',
);

const robinhoodConstants = read('apps/frontend/libs/common-const/src/robinhood.const.ts');
assert.ok(
  robinhoodConstants.includes("'https://docs.robinhood.com/chain/'"),
  'Robinhood docs URL must be current',
);
assert.ok(
  !`${chainInfo}\n${robinhoodConstants}`.includes('docs.robinhood.com/crypto/robinhood-chain'),
  'removed Robinhood docs URL reappeared',
);

for (const path of ['packages/sdk/src/orderbook.ts', 'apps/frontend/libs/common-utils/src/cowProtocolContracts.ts',
  'apps/frontend/libs/wallet/src/wagmi/config.ts',
  'apps/frontend/apps/cowswap-frontend/public/business/index.html',
  'apps/frontend/apps/ophis-landing/src/data/chains.ts']) {
  assert.doesNotMatch(read(path), /unichain/i, `${path}: retired Unichain was reintroduced`);
}
const intentChains = read('functions/api/intent.ts').match(/const CHAIN_VALUES = new Set\(\[([\s\S]*?)\]\)/);
assert.ok(intentChains, 'Intent API chain allowlist must remain explicit');
assert.doesNotMatch(intentChains[1], /unichain/i, 'Intent API must not advertise retired Unichain');

const business = read('apps/frontend/apps/cowswap-frontend/public/business/index.html');
const networkCards = [...business.matchAll(/<li class="chip" data-routes="([^"]+)">\s*<img[^>]+>\s*<span><span class="name">([^<]+)<\/span>/g)];
const namesForRoute = (route) => networkCards.filter(([, modes]) => modes.split(' ').includes(route)).map(([, , name]) => name);
const displayNames = { BNB: 'BNB Chain', 'Hyperliquid (Hypercore)': 'Hyperliquid' };
const nearConfig = read('apps/frontend/apps/cowswap-frontend/src/modules/nearDirect/nearDirect.constants.ts');
const nearRegistry = nearConfig.match(/export const DIRECT_NEAR_CHAINS:[^\n]+\n([\s\S]+?)\n}/)[1];
const nearNames = [...nearRegistry.matchAll(/label: '([^']+)'/g)].map(([, name]) => displayNames[name] ?? name);
const sameChainNames = [...chains.map(([name]) => displayNames[name] ?? name), 'Solana'];
assert.deepEqual(namesForRoute('same').sort(), sameChainNames.sort(), 'business same-chain coverage drift');
assert.deepEqual(namesForRoute('near').sort(), nearNames.sort(), 'business NEAR route coverage drift');
assert.equal(networkCards.length, new Set([...sameChainNames, ...nearNames]).size, 'one business card per supported network');

const businessSchema = JSON.parse(business.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
const businessFaq = businessSchema['@graph'].find((node) => node['@type'] === 'FAQPage');
const answerText = (html) => (html.match(/(?<=>)[^<>]+(?=<)/g) ?? []).join('').replace(/\s+/g, ' ').trim();
const visibleFaq = [...business.matchAll(/<details>\s*<summary>([^<]+)<\/summary>\s*<div class="body">([\s\S]*?)<\/div>\s*<\/details>/g)]
  .map(([, question, answer]) => [question.trim(), answerText(answer)]);
assert.ok(visibleFaq.length, 'business page must display its FAQ');
assert.deepEqual(
  businessFaq.mainEntity.map(({ name, acceptedAnswer }) => [name, acceptedAnswer.text]),
  visibleFaq,
  'business FAQ structured data must match the answers shown on the page',
);

console.log(`Verified ${chains.length} shared EVM mainnets plus the conditional HyperEVM market in Swap.`);
