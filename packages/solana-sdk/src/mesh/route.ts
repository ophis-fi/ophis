import {
  address,
  AccountRole,
  getAddressEncoder,
  getBase16Decoder,
  getBase16Encoder,
  getBase64Encoder,
  getProgramDerivedAddress,
  isOffCurveAddress,
  type Address,
  type AccountMeta,
} from '@solana/kit';
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from '@solana-program/token';

// TENET deployments and Tether's WDK Solana Legacy Mesh config, verified on mainnet.
export const MESH_POOLS = {
  42161: { eid: 30110, pool: '0x77652D5aba086137b595875263FC200182919B92' },
  1: { eid: 30101, pool: '0x1F748c76dE468e9D11bd340fA9D5CBADf315dFB0' },
} as const;
export type MeshChain = keyof typeof MESH_POOLS;
export interface MeshTransfer {
  chain: MeshChain;
  fromSolana: boolean;
  solana: string;
  evm: `0x${string}`;
  amount: bigint;
}

export const program = address('Fuww9mfc8ntAwxPUzFia7VJFAdvLppyZwhPJoXySZXf7');
export const store = address('HyXJcgYpURfDhgzuyRL7zxP4FhLg7LZQMeDrR4MXZcMN');
export const mint = address('Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB');
const escrow = address('F1YkdxaiLA1eJt12y3uMAQef48Td3zdJfYhzjphma8hG');
const endpoint = address('76y77prsiCMvXMjuoZ5VRrhG5qYBrUMYTE5WgHqgjEn6');
const uln = address('7a4WjyR8VZ7yZz5XJAKm39BUGn5iT9CKcv2pmG9tdXVH');
export const eventAuthority = address('B981t4zrZf3HCgtFFcw32D7Ukoa6saGMomeJcYNRwsQd');
export const hex = getBase16Decoder();
export const bytes = getBase16Encoder();
export const base64 = getBase64Encoder();
export const key = getAddressEncoder();
export const meshPeer = ('0x' + hex.decode(key.encode(store))) as `0x${string}`;

export function meshTerms(t: MeshTransfer) {
  if (typeof t.solana !== 'string' || typeof t.evm !== 'string')
    throw Error('Invalid wallet address.');
  const local = address(t.solana);
  if (
    !MESH_POOLS[t.chain] ||
    ![42161, 1].includes(t.chain) ||
    typeof t.fromSolana !== 'boolean' ||
    isOffCurveAddress(local) ||
    local === '11111111111111111111111111111111' ||
    !/^0x[0-9a-f]{40}$/i.test(t.evm) ||
    !BigInt(t.evm) ||
    typeof t.amount !== 'bigint' ||
    t.amount <= 0n ||
    t.amount >= 1n << 64n
  )
    throw Error('Invalid USDT bridge details.');
  return {
    ...MESH_POOLS[t.chain],
    recipient: ('0x' + hex.decode(key.encode(local))) as `0x${string}`,
    received: t.amount - (t.amount * 3n) / 10000n,
  };
}

export async function ata(owner: string) {
  return (
    await findAssociatedTokenPda({
      owner: address(owner),
      mint,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
    })
  )[0];
}

function meta(value: string, role = AccountRole.READONLY): AccountMeta {
  return { address: address(value), role };
}
const writable = (v: string) => meta(v, AccountRole.WRITABLE);

// Pin the executor, DVNs and price feeds. New configurations require a fresh simulation and review.
const feed = [
  '8ahPGPjEbpgGaZx2NV1iG5Shj7TDwvsjkEDcGWjt94TP',
  'CSFsUupvJEQQd1F4SsXGACJaxQX4eropQMkGV2696eeQ',
] as const;
const workers = [
  ['6doghB248px58JSSwG4qejQ46kFMW4AMj7vzJnWZHNZn', 'AwrbHeCyniXaQhiJZkLhgWdUCteeWSGaSN1sTfLiY7xK'],
  ['HtEYV4xB4wvsj5fgTkcfuChYpvGYzgzwvNhgDZQNh7wW', '4VDjp6XQaxoZf5RGwiPU9NR1EXSZn2TP4ATMmiSzLfhb'],
  ['3T7waVnx1W54ZA7XuRmXngoua4hEkRXciNL8stBJAUR4', 'JBt34GkVns6VSoP2dCPpViW28eqE4GNgKaoZPRP63wZs'],
] as const;

export const table = address('6zcTrmdkiQp6dZHYUxVr6A2XVDSYi44X1rcPtvwNcrXi');
export const programs: readonly Address[] = [
  endpoint,
  uln,
  address(workers[0][0]),
  address(feed[0]),
];

async function derive(programAddress: Address, ...seeds: (string | Uint8Array)[]) {
  return (await getProgramDerivedAddress({ programAddress, seeds }))[0];
}
export async function meshRoute(t: MeshTransfer): Promise<{
  source: Address;
  peer: Address;
  credits: Address;
  remote: Uint8Array;
  escrow: Address;
  endpoint: Address;
  quote: AccountMeta[];
  send: AccountMeta[];
}> {
  const { eid, pool } = meshTerms(t);
  const remote = Uint8Array.from(bytes.encode(pool.slice(2).padStart(64, '0')));
  const id = Uint8Array.of(0, 0, eid >> 8, eid);
  const sender = Uint8Array.from(key.encode(store));
  const lib = await derive(uln, 'MessageLib');
  const [
    peer,
    credits,
    config,
    defaults,
    info,
    settings,
    nonce,
    epEvent,
    send,
    defaultSend,
    libEvent,
    source,
  ] = await Promise.all([
    derive(program, 'Peer', id),
    derive(program, 'Credits'),
    derive(endpoint, 'SendLibraryConfig', sender, id),
    derive(endpoint, 'SendLibraryConfig', id),
    derive(endpoint, 'MessageLib', Uint8Array.from(key.encode(lib))),
    derive(endpoint, 'Endpoint'),
    derive(endpoint, 'Nonce', sender, id, remote),
    derive(endpoint, '__event_authority'),
    derive(uln, 'SendConfig', id, sender),
    derive(uln, 'SendConfig', id),
    derive(uln, '__event_authority'),
    ata(t.solana),
  ]);
  const common = [uln, config, defaults, info, settings];
  const library = [lib, send, defaultSend];
  const readonly = (a: string) => meta(a);
  const workerAccounts = workers.flatMap(([p, c]) => [meta(p), writable(c), ...feed.map(readonly)]);
  const payer = meta(t.solana, AccountRole.WRITABLE_SIGNER);
  const metas = [
    payer,
    meta(peer),
    writable(store),
    writable(credits),
    writable(source),
    writable(escrow),
    meta(mint),
    meta(TOKEN_PROGRAM_ADDRESS),
    meta(eventAuthority),
    meta(program),
    meta(endpoint),
    meta(store),
    ...common.map(readonly),
    writable(nonce),
    meta(epEvent),
    meta(endpoint),
    ...library.map(readonly),
    payer,
    meta(uln),
    meta('11111111111111111111111111111111'),
    meta(libEvent),
    meta(uln),
    ...workerAccounts,
  ];
  return {
    source,
    peer,
    credits,
    remote,
    escrow,
    endpoint,
    quote: [
      store,
      credits,
      peer,
      endpoint,
      ...common,
      nonce,
      ...library,
      ...workerAccounts.map((m) => m.address),
    ].map(readonly),
    send: metas.map((m) =>
      programs.includes(m.address)
        ? { ...m, lookupTableAddress: table, addressIndex: 67 + programs.indexOf(m.address) }
        : m,
    ),
  };
}
