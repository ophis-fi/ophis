import { afterEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ quote: vi.fn() }));
vi.mock('@cowprotocol/sdk-order-book', () => ({
  OrderBookApi: class { getQuote = mocks.quote; },
  OrderQuoteSideKindSell: { SELL: 'sell' },
  SigningScheme: { PRESIGN: 'presign' },
}));

import { getQuote } from './quote';
import { buildAppData } from './appData';
import { getWethAddress } from './weth';

const SELL = '0x3600000000000000000000000000000000000000';
const BUY = '0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1';
const OWNER = '0x1111111111111111111111111111111111111111';
afterEach(() => vi.clearAllMocks());

it.each(['sell', 'buy'])('rejects an Arc native %s before requesting a quote', async (leg) => {
  const native = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
  await expect(getQuote(5042, OWNER, leg === 'sell' ? native : SELL, leg === 'buy' ? native : BUY, '1000000', '{}', '0xhash'))
    .rejects.toThrow(/Arc \(5042\).*native-token/);
  expect(mocks.quote).not.toHaveBeenCalled();
});

it('quotes the original Arc ERC-20 tokens and six-decimal atomic amount', async () => {
  mocks.quote.mockResolvedValue({ quote: {} });
  await getQuote(5042, OWNER, SELL, BUY, '1000000', '{}', '0xhash');
  expect(mocks.quote).toHaveBeenCalledWith(expect.objectContaining({ sellToken: SELL, buyToken: BUY, sellAmountBeforeFee: '1000000' }));
});

it('keeps the previous Safe order document and referral fields byte for byte', async () => {
  const { fullAppData } = await buildAppData(10, OWNER, 'partner_1');
  expect(fullAppData).toBe(
    '{"appCode":"ophis","metadata":{"hooks":{},"ophisReferrer":{"code":"partner_1"},"partnerFee":{"recipient":"0x858f0F5eE954846D47155F5203c04aF1819eCeF8","volumeBps":1},"signer":"0x1111111111111111111111111111111111111111"},"version":"1.3.0"}',
  );
});

it('keeps wrapped token addresses as strings and rejects unknown networks', () => {
  expect(getWethAddress(1)).toBe('0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2');
  expect(getWethAddress(4663)).toBe('0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73');
  expect(() => getWethAddress(5042)).toThrow(/no known wrapped-native token/);
});
