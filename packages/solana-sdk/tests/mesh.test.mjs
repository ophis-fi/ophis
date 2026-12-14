import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { getBase58Decoder, getU64Encoder } from '@solana/kit';
import {
  meshTerms,
  meshRoute,
  program,
  eventAuthority,
  hex,
  bytes,
  store,
} from '../dist/mesh/route.js';
import { meshData } from '../dist/mesh/solana.js';
import { verifySolanaMesh } from '../dist/mesh/receipt.js';

const transfer = {
  chain: 42161,
  solana: 'Bmgmw1u58sjif5vHZvURGAw3rh2PFQ2LohZL1bHWDDUF',
  fromSolana: true,
  amount: 10007n,
  evm: '0x1111111111111111111111111111111111111111',
};
test('pins mainnet routes, SPL identity and six-decimal integer fees', async () => {
  assert.equal(meshTerms(transfer).received, 10004n);
  assert.equal(meshTerms({ ...transfer, amount: 1000000000n }).received, 999700000n);
  for (const patch of [
    { chain: 10 },
    { amount: 0n },
    { amount: 1n << 64n },
    { solana: store },
    { evm: '0x' + '0'.repeat(40) },
    { solana: 'bad' },
  ])
    assert.throws(() => meshTerms({ ...transfer, ...patch }));
  const route = await meshRoute(transfer);
  assert.equal(route.peer, '5FEMXXjueR7y6Z1uVDxTm4ZZXFp6XnxR1Xu1WmvwjxBF');
  assert.equal(
    (await meshRoute({ ...transfer, chain: 1 })).peer,
    '5UG4QLjpc7HrL1pF5A9WbtLJgocy64dq5c3cj83Mqxzn',
  );
  // Hash of the 40 ordered accounts in a finalized Arbitrum send with wallet-specific entries removed.
  const fixed = route.send.map((a, i) => ([0, 4, 23].includes(i) ? '_' : a.address)).join(',');
  assert.equal(
    createHash('sha256').update(fixed).digest('hex'),
    '99bd022f7c11ee4af8ee904f8af1b1e6e5eda3a4f35d75c448ac6f945b5204b5',
  );
  assert.deepEqual(
    route.send.filter((a) => a.role === 3).map((a) => a.address),
    [transfer.solana, transfer.solana],
  );
  assert.equal(
    hex.decode(meshData(transfer, 0x155bc5n)),
    '66fb14bb414b0c459e750000' +
      '11'.repeat(20).padStart(64, '0') +
      '172700000000000014270000000000000000000000c55b1500000000000000000000000000',
  );
});

test('accepts one exact destination event and rejects a different chain, amount, recipient or GUID', async () => {
  const t = { ...transfer, fromSolana: false };
  const { recipient, received, pool } = meshTerms(t);
  const signature = getBase58Decoder().decode(new Uint8Array(64).fill(5));
  const guid = 'ab'.repeat(32);
  const payload =
    '08b3786d2176bd509e750000' + pool.slice(2).padStart(64, '0') + '00'.repeat(8) + guid;
  const receipt =
    'e445a52e51cb9a1d908170439098c92a' +
    guid +
    '9e750000' +
    recipient.slice(2) +
    hex.decode(getU64Encoder().encode(received));
  const encode = (s) => getBase58Decoder().decode(bytes.encode(s));
  const ix = { programId: program, accounts: [, , , , , t.solana], data: encode(payload) };
  const event = {
    programId: program,
    accounts: [eventAuthority],
    stackHeight: 2,
    data: encode(receipt),
  };
  const tx = {
    transaction: { signatures: [signature], message: { instructions: [ix] } },
    meta: { err: null, innerInstructions: [{ index: 0, instructions: [event] }] },
  };
  assert.equal(await verifySolanaMesh(t, tx, signature, 1n), '0x' + guid);
  for (const patch of [
    { chain: 1 },
    { amount: 22n },
    { solana: 'HT8Z1yorDHTyNrnEM9oqtyp3rQwQnXxyvVfmnP8D69nw' },
  ])
    await assert.rejects(verifySolanaMesh({ ...t, ...patch }, tx, signature, 1n));
  ix.data = encode(payload.replace(guid, 'cc'.repeat(32)));
  await assert.rejects(verifySolanaMesh(t, tx, signature, 1n));
});

test('awaits consent and durable recovery before submission and never blindly resends', async (t) => {
  const { relayMesh } = await import('../dist/mesh/solana.js');
  const { sendSolanaMesh } = await import('../dist/mesh/index.js');
  await assert.rejects(sendSolanaMesh({ ...transfer, fromSolana: false }), /originate/);
  assert.throws(() => meshTerms({ ...transfer, evm: [transfer.evm] }));
  const pending = { signature: 'saved-signature', transaction: 'test' };
  const steps = [];
  t.mock.method(globalThis, 'fetch', async () => {
    steps.push('rpc');
    return new Response(null, { status: 504 });
  });
  const fail = async () => {
    throw Error('interrupted');
  };
  const check = async () => {
    await Promise.resolve();
    steps.push('check');
  };
  const save = async () => {
    await Promise.resolve();
    steps.push('saved');
  };
  await assert.rejects(relayMesh(pending, fail, save), /interrupted/);
  await assert.rejects(relayMesh(pending, check, fail), /interrupted/);
  assert.deepEqual(steps, ['check']);
  await assert.rejects(relayMesh(pending, check, save), /Do not send again.*saved-signature/);
  assert.deepEqual(steps, ['check', 'check', 'saved', 'rpc']);
});
