// Run only on an unsigned local 999 orderbook with quote-verification = "enforce".
const assert = require('node:assert/strict');
const {setTimeout: wait} = require('node:timers/promises');
assert.deepEqual(process.argv.slice(2), ['--read-only-live']);
const tokens = {
  WHYPE: '0x5555555555555555555555555555555555555555',
  USDT0: '0xb8ce59fc3717ada4c02eadf9682a9e934f625ebb',
  USDC: '0xb88339cb7199b77e23db6e890353e22632ba630f',
  UBTC: '0x9fdbda0a5e284c32744d2f17ee5c74b284993463',
  KHYPE: '0xfd739d4e423301ce9385c1fb8850539d657c296d',
  UETH: '0xbe6727b535545c67d5caa73dea54865b92cf7907',
  USOL: '0x068f321fa8fb9f0d135f290ef6a3e2813e1c8a29',
  USDM: '0xe2d2959f89b6389deb624bf076fe7d9e5401f377',
  KITTEN: '0x618275f8efe54c2afa87bfb9f210a52f0ff89364',
  LHYPE: '0x5748ae796ae46a4f1348a1693de4b50560485562',
};
const owner = '0x00000000000000000000000000000000a0000101';
const native = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';

async function quote(sellToken, buyToken, sellAmountBeforeFee, overrides = {}) {
  const deposit = sellToken === tokens.WHYPE;
  const response = await fetch('http://127.0.0.1:18099/api/v1/quote', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({
      from: owner, receiver: owner, sellToken, buyToken,
      kind: 'sell', sellAmountBeforeFee, validFor: 900, priceQuality: 'optimal',
      signingScheme: deposit ? 'eip1271' : 'eip712', onchainOrder: deposit,
      ...overrides,
    }),
  });
  return {status: response.status, data: await response.json()};
}

async function check() {
  // KITTEN/LHYPE has no direct pool, so it requires both legs to simulate.
  for (const [a, b, amount] of [
    ['WHYPE', 'USDT0', '100000000000000000'],
    ['WHYPE', 'USDC', '100000000000000000'],
    ['UBTC', 'KHYPE', '14180'],
    ['UETH', 'UBTC', '4400813184608652'],
    ['USOL', 'USDM', '117254729'],
    ['USDC', 'WHYPE', '6963221'],
    ['KITTEN', 'LHYPE', '1827402913017872059400'],
    ['USDC', 'USDT0', '6963221'],
  ]) {
    const buy = b === 'WHYPE' ? native : tokens[b];
    const {status, data} = await quote(tokens[a], buy, amount);
    assert.equal(status, 200, [a, b, status, data.errorType].join(' '));
    assert.equal(data.verified, true);
    assert.equal(data.quote.sellToken.toLowerCase(), tokens[a]);
    assert.equal(data.quote.buyToken.toLowerCase(), buy);
    assert.equal(BigInt(data.quote.sellAmount) + BigInt(data.quote.feeAmount), BigInt(amount));
    assert(BigInt(data.quote.buyAmount) > 0n);
    console.log(a, b, 'verified');
    await wait(3000);
  }
  for (const [buy, options, error] of [
    [tokens.WHYPE, {}, 'UnsupportedOrderType'],
    [owner, {}, 'UnsupportedToken'],
    [tokens.UBTC, {sellTokenBalance: 'external'}, 'UnsupportedSellTokenSource'],
  ]) {
    const {status, data} = await quote(tokens.USDC, buy, '6000000', options);
    assert.equal(status, 400, data.errorType);
    assert.equal(data.errorType, error);
  }
}
check().catch((err) => { console.error(err); process.exitCode = 1; });
