import {
  address,
  blockhash,
  getBase64Decoder,
  getU64Decoder,
  getU64Encoder,
  type Instruction,
} from '@solana/kit';
import { TOKEN_PROGRAM_ADDRESS } from '@solana-program/token';
import { compileOphisSolanaWalletTransaction } from '../transaction.js';
import {
  base64,
  bytes,
  hex,
  key,
  meshRoute,
  meshTerms,
  mint,
  program,
  store,
  programs,
  table,
  type MeshTransfer,
} from './route.js';

const genesis = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
export async function rpc<T>(method: string, params: unknown[] = []): Promise<T> {
  const response = await fetch('https://solana-rpc.publicnode.com', {
    method: 'POST',
    credentials: 'omit',
    signal: AbortSignal.timeout(15000),
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!response.ok) throw Error('Solana RPC unavailable. Try again.');
  const result = (await response.json()) as { result?: T; error?: unknown };
  if (result.error || result.result === undefined) throw Error('Solana RPC failed. Try again.');
  return result.result;
}

type Route = Awaited<ReturnType<typeof meshRoute>>;
type Account = { owner: string; data: [string, string]; executable: boolean };
function data(account: Account | undefined, owner: string, tag = '') {
  if (!account || account.owner !== owner || account.executable || account.data[1] !== 'base64')
    throw Error('Incorrect Solana owner.');
  const raw = base64.encode(account.data[0]);
  if (!hex.decode(raw).startsWith(tag)) throw Error('Incorrect Solana account.');
  return raw;
}
async function checkAccounts(t: MeshTransfer, r: Route) {
  const keys = [store, r.peer, mint, r.escrow, r.credits, t.solana, r.source, program, table];
  const [hash, { value: a }] = await Promise.all([
    rpc<string>('getGenesisHash'),
    rpc<{ value: Account[] }>('getMultipleAccounts', [
      keys,
      { encoding: 'base64', commitment: 'finalized' },
    ]),
  ]);
  const s = data(
    a[0],
    program,
    'c3d76886b9c3f072' +
      [mint, r.escrow, r.endpoint].map((v) => hex.decode(key.encode(v))).join(''),
  );
  // ALT entries are append-only. Check all four pinned program addresses before signing.
  const alt = data(a[8], 'AddressLookupTab1e1111111111111111111111111', '01000000ffffffffffffffff');
  if (
    s[243] !== 1 ||
    hex.decode(s.slice(244)) !== hex.decode(key.encode(table)) ||
    programs.some(
      (p, i) =>
        hex.decode(alt.slice(56 + 32 * (67 + i), 56 + 32 * (68 + i))) !== hex.decode(key.encode(p)),
    )
  )
    throw Error('Unexpected Solana lookup table.');
  data(a[1], program, 'b59d56c621c15ecb' + hex.decode(r.remote));
  data(a[4], program, 'a75c9c59e0defaed');
  const token = data(a[2], TOKEN_PROGRAM_ADDRESS);
  const mintKey = hex.decode(key.encode(mint));
  const vault = data(a[3], TOKEN_PROGRAM_ADDRESS, mintKey + hex.decode(key.encode(store)));
  if (
    hash !== genesis ||
    !a[7]?.executable ||
    s[241] !== 3 ||
    s[242] !== 0 ||
    token[44] !== 6 ||
    token[45] !== 1 ||
    vault[108] !== 1
  )
    throw Error('Unexpected Solana USDT deployment or fee.');
  if (
    a[5] &&
    (a[5].owner !== '11111111111111111111111111111111' || a[5].executable || a[5].data[0] !== '')
  )
    throw Error('Use a personal Solana wallet.');
  if (t.fromSolana || a[6]) {
    const account = data(a[6], TOKEN_PROGRAM_ADDRESS, mintKey + meshTerms(t).recipient.slice(2));
    if (account[108] !== 1 || (t.fromSolana && getU64Decoder().decode(account, 64) < t.amount))
      throw Error('Check your Solana USDT account and balance.');
  }
  if (!t.fromSolana && getU64Decoder().decode(vault, 64) < meshTerms(t).received)
    throw Error('Insufficient Solana USDT liquidity.');
}

export function meshData(t: MeshTransfer, fee?: bigint) {
  const { eid, received } = meshTerms(t);
  const u64 = getU64Encoder();
  const quote = fee === undefined;
  // Legacy Mesh Borsh layout. No extra options, compose payload or LZ token payment.
  return Uint8Array.from([
    ...bytes.encode(quote ? 'cf0031d6a0d34cd3' : '66fb14bb414b0c45'),
    eid,
    eid >> 8,
    0,
    0,
    ...bytes.encode(t.evm.slice(2).padStart(64, '0')),
    ...u64.encode(t.amount),
    ...u64.encode(received),
    0,
    0,
    0,
    0,
    0,
    ...(quote ? [0] : [...u64.encode(fee), ...u64.encode(0n)]),
  ]);
}
type Lifetime = { blockhash: string; lastValidBlockHeight: number };
function compile(t: MeshTransfer, life: Lifetime, ix: Instruction) {
  return compileOphisSolanaWalletTransaction({
    payer: address(t.solana),
    programAddress: program,
    expectedGenesisHash: genesis,
    context: {
      genesisHash: genesis,
      programAddress: program,
      blockhash: blockhash(life.blockhash),
      lastValidBlockHeight: BigInt(life.lastValidBlockHeight),
      contextSlot: 0n,
    },
    instructions: [
      {
        programAddress: address('ComputeBudget111111111111111111111111111111'),
        accounts: [],
        data: Uint8Array.of(2, 128, 26, 6, 0),
      },
      ix,
    ],
  });
}
type Simulation = { err: unknown; returnData?: { programId: string; data: [string, string] } };
async function simulate(wire: Uint8Array) {
  const { value } = await rpc<{ value: Simulation }>('simulateTransaction', [
    getBase64Decoder().decode(wire),
    { encoding: 'base64', commitment: 'confirmed', sigVerify: false },
  ]);
  if (value.err !== null)
    throw Error('Solana simulation failed. Check balances, fees and route availability.');
  return value.returnData;
}

export async function prepareMesh(t: MeshTransfer) {
  const route = await meshRoute(t);
  await checkAccounts(t, route);
  if (!t.fromSolana) return;
  const { value: life } = await rpc<{ value: Lifetime }>('getLatestBlockhash', [
    { commitment: 'finalized' },
  ]);
  const result = await simulate(
    compile(t, life, { programAddress: program, accounts: route.quote, data: meshData(t) }),
  );
  if (result?.programId !== program || result.data[1] !== 'base64')
    throw Error('Missing Solana fee quote.');
  const raw = base64.encode(result.data[0]);
  const fee = getU64Decoder().decode(raw);
  if (raw.length !== 16 || !fee || getU64Decoder().decode(raw, 8))
    throw Error('Invalid Solana fee quote.');
  const wire = compile(t, life, {
    programAddress: program,
    accounts: route.send,
    data: meshData(t, fee),
  });
  await simulate(wire);
  return { fee, wire };
}

export async function relayMesh(
  signed: { transaction: string; signature: string },
  check: () => void | Promise<void>,
  record: (signature: string) => void | Promise<void>,
): Promise<void> {
  await check();
  await record(signed.signature);
  try {
    const returned = await rpc<string>('sendTransaction', [
      signed.transaction,
      {
        encoding: 'base64',
        skipPreflight: false,
        preflightCommitment: 'confirmed',
        maxRetries: 0,
      },
    ]);
    if (returned === signed.signature) return;
  } catch {
    // An RPC timeout does not establish whether the signed message landed.
  }
  throw Error(
    'Submission uncertain. Do not send again. Check Solana signature ' + signed.signature,
  );
}
