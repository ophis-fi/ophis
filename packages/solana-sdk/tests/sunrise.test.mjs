import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AccountRole,
  appendTransactionMessageInstruction,
  compileTransaction,
  createTransactionMessage,
  generateKeyPairSigner,
  getBase58Decoder,
  getBase58Encoder,
  getBase64EncodedWireTransaction,
  getTransactionEncoder,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  signBytes,
} from '@solana/kit';
import { submitSunriseExecution } from '../../../functions/_shared/sunriseExecution.ts';
import { onRequest as orderHandler } from '../../../functions/api/sunrise/[action].ts';
import {
  inspectSunriseTransaction,
  prepareSunriseExecution,
  signReviewedSunriseQuote,
} from '../dist/sunrise.js';

const [trader, other, third, program] = await Promise.all(
  Array.from({ length: 4 }, () => generateKeyPairSigner()),
);
const expires = () => new Date(Date.now() + 10_000).toISOString();
function makePacket(version = 1, data = 1) {
  const message = setTransactionMessageLifetimeUsingBlockhash(
    { blockhash: program.address, lastValidBlockHeight: 50n },
    setTransactionMessageFeePayer(trader.address, createTransactionMessage({ version })),
  );
  return compileTransaction(
    appendTransactionMessageInstruction(
      {
        programAddress: program.address,
        accounts: [
          { address: other.address, role: AccountRole.WRITABLE_SIGNER },
          { address: third.address, role: AccountRole.READONLY_SIGNER },
        ],
        data: Uint8Array.of(data),
      },
      message,
    ),
  );
}
async function withSignature(tx, signer) {
  return {
    ...tx,
    signatures: {
      ...tx.signatures,
      [signer.address]: await signBytes(signer.keyPair.privateKey, tx.messageBytes),
    },
  };
}
const encode = (packet) => Uint8Array.from(getTransactionEncoder().encode(packet));

test('accepts only a fresh v1 packet with the expected payer and an empty trader slot', async () => {
  const tx = makePacket();
  const original = getBase64EncodedWireTransaction(tx);
  const review = inspectSunriseTransaction(original, trader.address, expires());
  assert.deepEqual(review.signerAddresses, [trader.address, other.address, third.address]);
  assert.throws(() => review.checkCurrent(other.address), /wallet changed/);
  assert.throws(() => review.checkCurrent(undefined), /wallet changed/);
  for (const expiry of ['not-a-date', '2000-01-01T00:00:00Z'])
    assert.throws(() => inspectSunriseTransaction(original, trader.address, expiry), /expired/);
  assert.throws(() => inspectSunriseTransaction(original, other.address, expires()), /fee payer/);
  assert.throws(
    () =>
      inspectSunriseTransaction(
        getBase64EncodedWireTransaction(makePacket(0)),
        trader.address,
        expires(),
      ),
    /v1/,
  );
  const alreadySigned = getBase64EncodedWireTransaction(await withSignature(tx, trader));
  assert.throws(
    () => inspectSunriseTransaction(alreadySigned, trader.address, expires()),
    /unsigned/,
  );
  assert.throws(
    () => inspectSunriseTransaction('A'.repeat(6000), trader.address, expires()),
    /size/,
  );
});

test('accepts only the trader signature on the reviewed message and preserves every other slot', async () => {
  for (const original of [makePacket(), await withSignature(makePacket(), other)]) {
    const review = inspectSunriseTransaction(
      getBase64EncodedWireTransaction(original),
      trader.address,
      expires(),
    );
    const signed = await withSignature(original, trader);
    const current = () => trader.address;
    assert.equal(
      await review.checkWalletResult(encode(signed), current),
      getBase58Decoder().decode(signed.signatures[trader.address]),
    );
    await assert.rejects(review.checkWalletResult(encode(original), current), /Missing/);
    const badSig = {
      ...signed,
      signatures: { ...signed.signatures, [trader.address]: new Uint8Array(64).fill(1) },
    };
    await assert.rejects(
      review.checkWalletResult(encode(badSig), current),
      /Invalid Sunrise trader signature/,
    );
    const changedSlot = {
      ...signed,
      signatures: { ...signed.signatures, [other.address]: new Uint8Array(64).fill(1) },
    };
    await assert.rejects(
      review.checkWalletResult(encode(changedSlot), current),
      /changed the Sunrise transaction/,
    );
    const changedPrice = await withSignature(makePacket(1, 2), trader);
    await assert.rejects(
      review.checkWalletResult(encode(changedPrice), current),
      /changed the Sunrise transaction/,
    );
    let accountChecks = 0;
    await assert.rejects(
      review.checkWalletResult(encode(signed), () =>
        ++accountChecks === 1 ? trader.address : other.address,
      ),
      /wallet changed/,
    );
  }
});

test('expiry while checking the wallet result invalidates the response', async (t) => {
  const tx = makePacket();
  const signed = await withSignature(tx, trader);
  const now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const review = inspectSunriseTransaction(
    getBase64EncodedWireTransaction(tx),
    trader.address,
    new Date(now + 100).toISOString(),
  );
  let checked = false;
  await assert.rejects(
    review.checkWalletResult(encode(signed), () => {
      if (checked) Date.now.mock.mockImplementation(() => now + 100);
      checked = true;
      return trader.address;
    }),
    /expired/,
  );
});

async function localApproval(remember, send, overrides = {}) {
  const tx = makePacket();
  const options = {
    quote: {
      routeName: 'rfq-fill',
      quoteId: 'local-quote',
      providerRequestId: other.address,
      unsignedTransaction: getBase64EncodedWireTransaction(tx),
      expiresAt: expires(),
    },
    trader: trader.address,
    walletPacket: encode(await withSignature(tx, trader)),
    currentTrader: () => trader.address,
    remember,
    send,
    ...overrides,
  };
  return { approval: await prepareSunriseExecution(options), options };
}

test('rehearses approval, a lost response, duplicate clicks, exact replay and a partial-fill receipt', async (t) => {
  let saved;
  const bodies = [];
  const save = (hash) => {
    saved = hash;
  };
  const send = (body, hash) =>
    submitSunriseExecution('fixture', body, hash, new AbortController().signal);
  const { approval, options } = await localApproval(save, send);
  const originalPacket = Buffer.from(options.walletPacket).toString('base64');
  // Navigation/input changes cannot alter the prepared request.
  options.walletPacket.fill(0);
  options.quote.quoteId = 'different-quote';
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url === 'https://api.sunrise.xyz/v1/execute') {
      assert.equal(saved, approval.transaction);
      assert.equal(init.redirect, 'manual');
      assert.equal(init.headers.authorization, 'Bearer fixture');
      bodies.push(init.body);
      if (bodies.length === 1) throw Error('connection lost after submission');
      return Response.json({
        success: true,
        data: { txHash: saved, status: 'CONFIRMED', done: true },
      });
    }
    assert.equal(url, 'https://api.sunrise.xyz/v1/orders/' + saved);
    return Response.json({
      success: true,
      data: {
        txHash: saved,
        orders: [
          {
            orderId: other.address,
            type: 'rfq',
            status: 'PARTIALLY_FILLED',
            details: {
              openTxHash: saved,
              fillTxHash: '3'.repeat(87),
              deliveredAmountRaw: '42',
              returnedAmountRaw: '9',
            },
          },
        ],
      },
    });
  });
  const first = approval.submit();
  assert.equal(first, approval.submit());
  assert.deepEqual(await first, { status: 'confirmed', transaction: saved });
  await approval.submit();
  assert.equal(bodies.length, 2);
  assert.equal(bodies[0], bodies[1]);
  assert.deepEqual(JSON.parse(bodies[0]), {
    quoteId: 'local-quote',
    routeName: 'rfq-fill',
    providerRequestId: other.address,
    signedTransaction: originalPacket,
  });

  // A fresh tab view needs only the public opening signature to reconcile the fill.
  const orders = await orderHandler({
    request: new Request('https://swap.ophis.fi/api/sunrise/order?tx=' + saved),
    params: { action: 'order' },
    env: {
      SUNRISE_API_KEY: 'fixture',
      OPHIS_RELAY_RATE_LIMITER: {
        idFromName: (id) => id,
        get: () => ({ fetch: () => Response.json({ success: true }) }),
      },
    },
  });
  assert.equal(orders.status, 200);
  assert.deepEqual((await orders.json()).orders[0], {
    orderId: other.address,
    status: 'PARTIALLY_FILLED',
    delivered: '42',
    returned: '9',
    transaction: '3'.repeat(87),
  });
});

test('persistence, identity and expiry are checked before the first submission', async () => {
  const send = () => assert.fail('unexpected submission');
  let { approval } = await localApproval(() => {
    throw Error('storage unavailable');
  }, send);
  await assert.rejects(approval.submit(), /storage unavailable/);
  let attempts = 0;
  ({ approval } = await localApproval(
    () => {
      if (++attempts === 1) throw Error('temporary storage error');
    },
    async () => 'sent',
  ));
  await assert.rejects(approval.submit(), /temporary storage error/);
  assert.equal(await approval.submit(), 'sent');
  assert.equal(attempts, 2);
  let connected = trader.address;
  ({ approval } = await localApproval(
    () => {
      connected = undefined;
    },
    send,
    { currentTrader: () => connected },
  ));
  await assert.rejects(approval.submit(), /wallet changed/);
  const { options } = await localApproval(() => {}, send);
  for (const change of [
    { routeName: 'another-route' },
    { quoteId: '' },
    { providerRequestId: 'a b' },
  ])
    await assert.rejects(
      prepareSunriseExecution({ ...options, quote: { ...options.quote, ...change } }),
      /identifiers/,
    );
  await assert.rejects(
    prepareSunriseExecution({
      ...options,
      quote: { ...options.quote, expiresAt: new Date(0).toISOString() },
    }),
    /expired/,
  );
});

test('ambiguous executions reconcile, while definitive refusals permit a new review', async (t) => {
  const tx = '2'.repeat(87);
  const failure = (status) =>
    Response.json({ success: false, error: { code: 'example' } }, { status });
  const supportId = 'sunrise-provider-request';
  const unavailable = () =>
    new Response(null, { status: 502, headers: { 'x-request-id': supportId } });
  let replies = [];
  const net = t.mock.method(globalThis, 'fetch', async () => {
    assert.ok(replies.length);
    return replies.shift();
  });
  const cases = [
    [
      [Response.json({ success: true, data: { txHash: tx, status: 'SUBMITTED', done: false } })],
      'check_receipt',
    ],
    [[failure(409)], 'requote'],
    [[failure(403)], 'rejected'],
    [[failure(410)], 'check_receipt'],
    [
      [
        Response.json({
          success: true,
          data: { txHash: '3'.repeat(87), status: 'CONFIRMED', done: true },
        }),
      ],
      'check_receipt',
    ],
    [[new Response(null, { status: 429, headers: { 'retry-after': '120' } })], 'check_receipt'],
    [[new Response(null, { status: 503 }), failure(409)], 'check_receipt'],
    [[unavailable(), unavailable()], 'contact_support'],
  ];
  for (const [responses, expected] of cases) {
    replies = [...responses];
    net.mock.resetCalls();
    const outcome = await submitSunriseExecution('fixture', '{}', tx, new AbortController().signal);
    assert.equal(outcome.status, expected);
    assert.equal(outcome.transaction, tx);
    if (expected === 'contact_support') assert.equal(outcome.requestId, supportId);
    assert.equal(net.mock.callCount(), responses.length);
  }
  net.mock.resetCalls();
  assert.equal(
    (await submitSunriseExecution('fixture', '{}', tx, AbortSignal.abort())).status,
    'check_receipt',
  );
  assert.equal(net.mock.callCount(), 0);
});

test('wallet approval requires verified terms, mainnet, v1 and the reviewed account before prompting', async () => {
  const tx = makePacket();
  const unsignedTransaction = getBase64EncodedWireTransaction(tx);
  const account = {
    address: trader.address,
    chains: ['solana:mainnet'],
    publicKey: getBase58Encoder().encode(trader.address),
    features: ['solana:signTransaction'],
  };
  let prompts = 0;
  let verified = false;
  const signing = {
    supportedTransactionVersions: [1],
    async signTransaction(input) {
      prompts++;
      assert.ok(verified);
      assert.deepEqual(input.transaction, encode(tx));
      assert.equal(input.account, account);
      assert.equal(input.chain, 'solana:mainnet');
      return [{ signedTransaction: encode(await withSignature(tx, trader)) }];
    },
  };
  const wallet = {
    accounts: [account],
    chains: ['solana:mainnet'],
    features: { 'solana:signTransaction': signing },
  };
  const input = {
    quote: {
      quoteId: 'local-reviewed-quote',
      routeName: 'rfq-fill',
      providerRequestId: other.address,
      expiresAt: expires(),
      unsignedTransaction,
    },
    trader: trader.address,
    account,
    wallet,
    currentTrader: () => trader.address,
    verifyOrderTerms: async (quote) => {
      verified = quote.unsignedTransaction === unsignedTransaction;
      return verified;
    },
  };
  await assert.rejects(
    signReviewedSunriseQuote({ ...input, verifyOrderTerms: undefined }),
    /Unverified/,
  );
  await assert.rejects(
    signReviewedSunriseQuote({ ...input, verifyOrderTerms: async () => false }),
    /Unverified/,
  );
  signing.supportedTransactionVersions = [0];
  await assert.rejects(signReviewedSunriseQuote(input), /v1/);
  signing.supportedTransactionVersions = [1];
  wallet.chains = [];
  await assert.rejects(signReviewedSunriseQuote(input), /mainnet/);
  wallet.chains = ['solana:mainnet'];
  await assert.rejects(
    signReviewedSunriseQuote({ ...input, currentTrader: () => other.address }),
    /wallet changed/,
  );
  await assert.rejects(
    signReviewedSunriseQuote({
      ...input,
      verifyOrderTerms: async () => {
        wallet.accounts = [];
        return true;
      },
    }),
    /wallet changed/,
  );
  assert.equal(prompts, 0);
  wallet.accounts = [account];
  const approved = await signReviewedSunriseQuote(input);
  const approval = await prepareSunriseExecution({
    ...input,
    ...approved,
    remember: () => {},
    send: async (_body, hash) => hash,
  });
  assert.equal(await approval.submit(), approval.transaction);
  assert.equal(prompts, 1);
});

test('only the unchanged server-issued approval and its trader signature can reach execution', async (t) => {
  const { sealSunriseApproval, restoreSunriseSubmission } =
    await import('../dist/sunrise-approval.js');
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
  const wrongKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
  const { options } = await localApproval(
    () => {},
    async () => {},
  );
  const order = {
    trader: trader.address,
    inputMint: other.address,
    outputMint: third.address,
    inputAmount: '100',
    quote: options.quote,
  };
  const verifiedMint = other.address;
  const expectedPacket = options.quote.unsignedTransaction;
  const verify = async (value) =>
    value.inputMint === verifiedMint &&
    value.inputAmount === '100' &&
    value.quote.unsignedTransaction === expectedPacket;
  await assert.rejects(
    sealSunriseApproval(key, { ...order, inputAmount: '101' }, verify),
    /Unverified/,
  );
  await assert.rejects(
    sealSunriseApproval(key, { ...order, quote: { ...order.quote, quoteId: '' } }, verify),
    /identifiers/,
  );
  const encrypt = crypto.subtle.encrypt.bind(crypto.subtle);
  const lateEncryption = t.mock.method(crypto.subtle, 'encrypt', async (...args) => {
    const bytes = await encrypt(...args);
    t.mock.method(Date, 'now', () => Date.parse(order.quote.expiresAt) + 1);
    return bytes;
  });
  await assert.rejects(sealSunriseApproval(key, order, verify), /expired/);
  lateEncryption.mock.restore();
  Date.now.mock.restore();
  const ticket = await sealSunriseApproval(key, order, verify);
  const saved = [];
  const sent = [];
  const input = {
    key,
    ticket,
    trader: trader.address,
    walletPacket: options.walletPacket,
    remember: (hash) => {
      saved.push(hash);
    },
    send: async (body, hash) => {
      sent.push(JSON.parse(body));
      return hash;
    },
  };
  const altered = Buffer.from(ticket, 'base64');
  altered[altered.length - 1] ^= 1;
  for (const change of [
    { ticket: altered.toString('base64') },
    { key: wrongKey },
    { trader: third.address },
  ])
    await assert.rejects(
      restoreSunriseSubmission({ ...input, ...change }),
      /Invalid Sunrise approval/,
    );
  const otherPacket = encode(await withSignature(makePacket(1, 2), trader));
  await assert.rejects(
    restoreSunriseSubmission({ ...input, walletPacket: otherPacket }),
    /changed/,
  );
  assert.deepEqual(sent, []);
  order.quote.quoteId = 'changed-after-issue';
  const restored = await restoreSunriseSubmission(input);
  assert.equal(await restored.submit(), restored.transaction);
  assert.deepEqual(saved, [restored.transaction]);
  assert.equal(sent[0].quoteId, 'local-quote');
});
