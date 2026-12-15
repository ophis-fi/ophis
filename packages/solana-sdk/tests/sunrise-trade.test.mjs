import assert from 'node:assert/strict';
import test from 'node:test';
import {
  generateKeyPairSigner,
  getBase58Decoder,
  getBase64EncodedWireTransaction,
  getCompiledTransactionMessageEncoder,
  getTransactionEncoder,
  signBytes,
} from '@solana/kit';
import {
  findAssociatedTokenPda,
  ASSOCIATED_TOKEN_PROGRAM_ADDRESS as ataProgram,
} from '@solana-program/token';
import { onRequest } from '../../../functions/api/sunrise/[action].ts';
import { reviewSunriseTerms } from '../dist/sunrise-terms.js';
import {
  TOKEN_PROGRAM_ADDRESS as spl,
  TOKEN_2022_PROGRAM_ADDRESS as stockProgram,
  SOLANA_NATIVE_ASSET as system,
} from '../dist/tokens.js';

const [payer, order, maker, escrow, stock, block] = await Promise.all(
  Array.from({ length: 6 }, () => generateKeyPairSigner()),
);
const mint = stock.address;
const trader = payer.address;
const usdc = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const program = 'HqJ8ToyS6dqZiaMX51CTm1H6tzi6aVJ7DE4ERnGXzQHG';
const config = '5ZcW1PTradHvcHwFjcaasmRFxH9RPN4tA79RMABM8zDt';
const market = 'AAdZnnTzJqGZyESYfBRqVQvX56navHSiYaous1LBiaLM';
const memo = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
const terms = {
  trader,
  mint,
  multiplier: 1,
  direction: 'buy',
  fromAmount: '10000000',
  toAmount: '30000',
};
const associated = async (owner, mint, tokenProgram) =>
  (await findAssociatedTokenPda({ owner: owner.address, mint, tokenProgram }))[0];
const accounts = await Promise.all(
  [payer, maker, escrow].flatMap((a) => [
    associated(a, mint, stockProgram),
    associated(a, usdc, spl),
  ]),
);

function transaction(change = () => {}) {
  const staticAccounts = [
    trader,
    order.address,
    maker.address,
    ...accounts,
    system,
    memo,
    spl,
    stockProgram,
    config,
    mint,
    market,
    ataProgram,
    usdc,
    escrow.address,
    program,
  ];
  const open = Buffer.alloc(66);
  open.writeBigUInt64BE(0x4e2f3af51cf314c6n);
  open.writeBigUInt64LE(30000n, 9);
  open.writeBigUInt64LE(1n, 17);
  open.writeBigUInt64LE(10000000n, 25);
  open.writeBigUInt64LE(1n, 33);
  open.writeDoubleLE(1, 41);
  open.writeDoubleLE(1, 49);
  open[57] = 1;
  const transfer = Buffer.alloc(10);
  transfer[0] = 12;
  transfer.writeBigUInt64LE(30000n, 1);
  transfer[9] = 6;
  const ix = [
    [19, [13, 0, 14, 17, 15, 2, 2, 5, 6, 0, 3, 4, 1, 18, 8, 7, 2, 6, 5, 12, 11, 16, 9], open],
    [12, [5, 14, 7, 2], transfer],
    [
      19,
      [13, 0, 2, 0, 14, 17, 15, 2, 2, 5, 6, 0, 3, 4, 1, 18, 8, 7, 19, 19, 19, 12, 11, 16, 10, 9],
      Buffer.from('c74b66f729eec29a', 'hex'),
    ],
  ];
  const message = {
    version: 1,
    lifetimeToken: block.address,
    staticAccounts,
    numStaticAccounts: staticAccounts.length,
    header: {
      numSignerAccounts: 3,
      numReadonlySignerAccounts: 1,
      numReadonlyNonSignerAccounts: 11,
    },
    configMask: 15,
    configValues: [
      { kind: 'u64', value: 40000n },
      { kind: 'u32', value: 400000 },
      { kind: 'u32', value: 67108864 },
    ],
    numInstructions: ix.length,
    instructionHeaders: ix.map(([programAccountIndex, a, d]) => ({
      programAccountIndex,
      numInstructionAccounts: a.length,
      numInstructionDataBytes: d.length,
    })),
    instructionPayloads: ix.map(([, instructionAccountIndices, instructionData]) => ({
      instructionAccountIndices,
      instructionData,
    })),
  };
  change(message);
  return {
    messageBytes: getCompiledTransactionMessageEncoder().encode(message),
    signatures: { [trader]: null, [order.address]: null, [maker.address]: null },
  };
}
function quote(tx) {
  return {
    routeName: 'rfq-fill',
    quoteId: 'fixture',
    providerRequestId: 'local-only',
    fromToken: usdc,
    toToken: mint,
    fromAmount: terms.fromAmount,
    toAmount: terms.toAmount,
    slippageBps: 0,
    expiresAt: new Date(Date.now() + 10000).toISOString(),
    unsignedTransaction: getBase64EncodedWireTransaction(tx),
  };
}

test('binds the order to both amounts, wallet accounts, fee and exact settlement instructions', async () => {
  const valid = quote(transaction());
  assert.equal(await reviewSunriseTerms(valid, terms), 40000n);
  for (const delta of [
    { trader: maker.address },
    { multiplier: 2 },
    { multiplier: undefined },
    { mint: block.address },
    { direction: 'sell' },
    { fromAmount: '10000001' },
    { toAmount: '29999' },
  ]) {
    await assert.rejects(reviewSunriseTerms(valid, { ...terms, ...delta }));
  }
  for (const edit of [
    (m) => {
      const open = m.instructionPayloads[0].instructionData;
      open.writeDoubleLE(2, 41);
      open.writeDoubleLE(2, 49);
      m.instructionPayloads[1].instructionData.writeBigUInt64LE(15000n, 1);
    },
    (m) => (m.configValues[0].value = 40001n),
    (m) => (m.instructionPayloads[0].instructionAccountIndices[10] = 5),
    (m) => (m.instructionPayloads[0].instructionData[58] = 1),
    (m) => (m.instructionPayloads[1].instructionAccountIndices[3] = 0),
    (m) => (m.instructionPayloads[1].instructionData[1] = 0),
    (m) => (m.instructionHeaders[2].programAccountIndex = 9),
    (m) => (m.instructionPayloads[2].instructionData[0] = 0),
    (m) => (m.staticAccounts[3] = block.address),
  ])
    await assert.rejects(reviewSunriseTerms(quote(transaction(edit)), terms));
  await assert.rejects(
    reviewSunriseTerms({ ...valid, expiresAt: new Date(0).toISOString() }, terms),
  );
});

test('same-origin preparation and submission use a sealed order and only the validated wallet signature', async (t) => {
  const tx = transaction();
  const signature = await signBytes(payer.keyPair.privateKey, tx.messageBytes);
  const signedTransaction = Buffer.from(
    getTransactionEncoder().encode({
      ...tx,
      signatures: { ...tx.signatures, [trader]: signature },
    }),
  ).toString('base64');
  let sends = 0;
  let scale = '1';
  let effective;
  let slippage = 0;
  const now = Math.floor(Date.now() / 1000);
  t.mock.method(globalThis, 'fetch', async (u, opts) => {
    if (u === 'https://solana-rpc.publicnode.com') {
      if (JSON.parse(opts.body).method === 'getBlockTime') {
        assert.deepEqual(JSON.parse(opts.body).params, [42]);
        return Response.json({ jsonrpc: '2.0', id: 1, result: now });
      }
      assert.deepEqual(JSON.parse(opts.body).params, [
        mint,
        { encoding: 'jsonParsed', commitment: 'finalized' },
      ]);
      return Response.json({
        jsonrpc: '2.0',
        id: 1,
        result: {
          context: { slot: 42 },
          value: {
            owner: stockProgram,
            executable: false,
            data: {
              parsed: {
                type: 'mint',
                info: {
                  decimals: 6,
                  isInitialized: true,
                  extensions: [
                    {
                      extension: 'scaledUiAmountConfig',
                      state: {
                        multiplier: scale,
                        newMultiplierEffectiveTimestamp: effective,
                        newMultiplier: typeof scale === 'number' ? 1 : '1',
                      },
                    },
                  ],
                },
              },
            },
          },
        },
      });
    }
    const data = (payload) => Response.json({ success: true, data: payload });
    if (u.startsWith('https://api.sunrise.xyz/v1/tokens?'))
      return data({
        tokens: [
          {
            issuer: 'backpack_securities',
            chain: 'solana',
            assetClass: 'stock',
            address: mint,
            name: 'Test',
            symbol: 'TEST',
            decimals: 6,
          },
        ],
        pagination: { nextCursor: null },
      });
    if (u.endsWith('/v1/quotes')) {
      assert.deepEqual(JSON.parse(opts.body), {
        fromToken: usdc,
        toToken: mint,
        fromAmount: terms.fromAmount,
        fromAddress: trader,
      });
      return data({ quotes: [{ ...quote(tx), slippageBps: slippage }] });
    }
    assert.equal(u, 'https://api.sunrise.xyz/v1/execute');
    sends++;
    assert.deepEqual(JSON.parse(opts.body), {
      signedTransaction,
      routeName: 'rfq-fill',
      quoteId: 'fixture',
      providerRequestId: 'local-only',
    });
    return data({ txHash: getBase58Decoder().decode(signature), status: 'CONFIRMED', done: false });
  });
  const env = {
    SUNRISE_API_KEY: 'mock',
    SUNRISE_APPROVAL_KEY: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex'),
    OPHIS_RELAY_RATE_LIMITER: {
      idFromName: (s) => s,
      get: () => ({ fetch: async () => Response.json({ success: true }) }),
    },
  };
  const origin = 'https://example.test';
  const call = (action, body, source = origin) =>
    onRequest({
      env,
      params: { action },
      request: new Request(origin + '/api/sunrise/' + action, {
        method: 'POST',
        headers: { origin: source, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    });
  const ask = { mint, direction: 'buy', trader, amount: terms.fromAmount };
  assert.equal((await call('prepare', ask, 'https://elsewhere.test')).status, 403);
  scale = '2';
  assert.equal((await call('prepare', ask)).status, 422);
  effective = now + 300;
  assert.equal((await call('prepare', ask)).status, 422);
  effective = now;
  assert.equal((await call('prepare', ask)).status, 422);
  effective = now - 300;
  assert.equal((await call('prepare', ask)).status, 200);
  slippage = 5;
  assert.equal((await call('prepare', ask)).status, 422);
  slippage = undefined;
  assert.equal((await call('prepare', ask)).status, 200);
  slippage = 0;
  scale = 1;
  assert.equal((await call('prepare', ask)).status, 200);
  scale = '1';
  const prepared = await call('prepare', ask);
  assert.equal(prepared.status, 200);
  const { ticket } = await prepared.json();
  const send = { trader, ticket, signedTransaction };
  for (const bad of [
    { ticket: ticket.slice(8) },
    { trader: maker.address },
    { signedTransaction: getBase64EncodedWireTransaction(tx) },
    { quoteId: 'override' },
  ]) {
    assert.equal((await call('execute', { ...send, ...bad })).status, 400);
  }
  assert.equal(sends, 0);
  const clock = t.mock.method(Date, 'now', () => (now + 60) * 1000);
  const expired = await call('execute', send);
  assert.equal(expired.status, 409);
  assert.deepEqual(await expired.json(), { code: 'quote_expired' });
  assert.equal(sends, 0);
  clock.mock.restore();
  const receipt = await call('execute', send);
  assert.equal(receipt.status, 200);
  assert.equal((await receipt.json()).status, 'check_receipt');
  assert.equal(sends, 1);
});

test('checks a scaled sale and rejects a different settlement destination', async () => {
  const settlementOwner = '2nGVsJN3tTUCEDm9KUaM91nj2xoPU8y1anmzKmb9eHfG';
  const settlement = await associated({ address: settlementOwner }, mint, stockProgram);
  const sale = {
    ...terms,
    direction: 'sell',
    fromAmount: terms.toAmount,
    toAmount: terms.fromAmount,
    multiplier: 1.0005320294802484,
  };
  function sell(destination) {
    return transaction((m) => {
      m.staticAccounts[15] = 'CNRKELjYDm2T2LahkVLPjrDS4u3fQ7AG4o8w1JktTHZU';
      m.staticAccounts.splice(9, 0, settlement);
      m.staticAccounts.push(settlementOwner);
      m.header.numReadonlyNonSignerAccounts = 12;
      m.numStaticAccounts = m.staticAccounts.length;
      const [open, stockTransfer] = m.instructionPayloads.map((p) => p.instructionData);
      open[8] = 1;
      open.writeDoubleLE(1.000531028948219, 41);
      open.writeDoubleLE(1.000533030012278, 49);
      const payment = Buffer.from(stockTransfer);
      payment.writeBigUInt64LE(10000000n, 1);
      stockTransfer.writeBigUInt64LE(29984n, 1);
      const ix = [
        [17, [0, 4, 0, 18, 10, 12], Buffer.of(1)],
        [20, [14, 0, 15, 18, 16, 2, 2, 5, 6, 0, 3, 4, 1, 19, 8, 7, 2, 6, 5, 13, 12, 17, 10], open],
        [12, [6, 18, 8, 2], payment],
        [
          20,
          [
            14, 0, 2, 0, 15, 18, 16, 2, 2, 5, 6, 0, 3, 4, 1, 19, 8, 7, 20, 20, 20, 13, 12, 17, 11,
            10,
          ],
          Buffer.from('e8a2402f21eb4612', 'hex'),
        ],
        [17, [0, 9, 21, 15, 10, 13], Buffer.of(1)],
        [13, [5, 15, destination, 2], stockTransfer],
      ];
      m.numInstructions = ix.length;
      m.instructionHeaders = ix.map(([programAccountIndex, a, d]) => ({
        programAccountIndex,
        numInstructionAccounts: a.length,
        numInstructionDataBytes: d.length,
      }));
      m.instructionPayloads = ix.map(([, instructionAccountIndices, instructionData]) => ({
        instructionAccountIndices,
        instructionData,
      }));
    });
  }
  assert.equal(await reviewSunriseTerms(quote(sell(9)), sale), 40000n);
  await assert.rejects(reviewSunriseTerms(quote(sell(7)), sale));
});
