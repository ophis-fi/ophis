import { getBase58Encoder, getU64Decoder } from '@solana/kit';
import { ata, eventAuthority, hex, key, meshTerms, program, type MeshTransfer } from './route.js';
import { meshData, rpc } from './solana.js';

interface Instruction {
  programId: string;
  accounts: string[];
  data: string;
  stackHeight?: number;
}
interface Finalized {
  transaction: {
    signatures: string[];
    message: { accountKeys: { pubkey: string; signer: boolean }[]; instructions: Instruction[] };
  };
  meta: { err: unknown; innerInstructions: { index: number; instructions: Instruction[] }[] };
}
export function checkMeshSignature(hash: string) {
  if (!/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(hash) || getBase58Encoder().encode(hash).length !== 64)
    throw Error('Invalid Solana signature.');
  return hash;
}

export async function verifySolanaMesh(t: MeshTransfer, tx: Finalized, hash: string, fee: bigint) {
  const { eid, received, recipient, pool } = meshTerms(t);
  const { message, signatures } = tx.transaction;
  const index = message.instructions.findIndex((ix) => ix.programId === program);
  const ix = message.instructions[index];
  if (
    signatures[0] !== checkMeshSignature(hash) ||
    tx.meta.err !== null ||
    !ix ||
    message.instructions.filter((i) => i.programId === program).length !== 1
  )
    throw Error('Missing finalized TENET transfer.');
  const events = tx.meta.innerInstructions
    .find((group) => group.index === index)
    ?.instructions.filter(
      (i) => i.programId === program && i.stackHeight === 2 && i.accounts[0] === eventAuthority,
    );
  if (events?.length !== 1 || !events[0]) throw Error('Missing TENET receipt.');
  const decode = getBase58Encoder();
  const event = decode.encode(events[0].data);
  const expected = t.fromSolana
    ? 'e445a52e51cb9a1d6cabdb02bd156e6e'
    : 'e445a52e51cb9a1d908170439098c92a';
  const owner = t.fromSolana ? hex.decode(key.encode(await ata(t.solana))) : recipient.slice(2);
  if (
    event.length !== (t.fromSolana ? 100 : 92) ||
    hex.decode(event.slice(0, 16)) !== expected ||
    new DataView(Uint8Array.from(event).buffer).getUint32(48, true) !== eid ||
    hex.decode(event.slice(52, 84)) !== owner ||
    getU64Decoder().decode(event, event.length - 8) !== received
  )
    throw Error('TENET receipt does not match the reviewed transfer.');
  const guid = hex.decode(event.slice(16, 48));
  const data = hex.decode(decode.encode(ix.data));
  if (t.fromSolana) {
    if (
      ix.accounts[0] !== t.solana ||
      !message.accountKeys.some((k) => k.signer && k.pubkey === t.solana) ||
      getU64Decoder().decode(event, 84) !== t.amount ||
      data !== hex.decode(meshData(t, fee))
    )
      throw Error('Wrong Solana send.');
  } else if (
    !data.startsWith(
      '08b3786d2176bd50' +
        hex.decode(event.slice(48, 52)) +
        pool.slice(2).toLowerCase().padStart(64, '0'),
    ) ||
    data.slice(104, 168) !== guid ||
    ix.accounts[5] !== t.solana
  )
    throw Error('Wrong Solana delivery.');
  return ('0x' + guid) as `0x${string}`;
}

export async function solanaMeshReceipt(t: MeshTransfer, hash: string, fee: bigint) {
  const tx = await rpc<Finalized | null>('getTransaction', [
    checkMeshSignature(hash),
    {
      maxSupportedTransactionVersion: 1,
      encoding: 'jsonParsed',
      commitment: 'finalized',
    },
  ]);
  if (!tx) throw Error('Waiting for a finalized Solana receipt.');
  return verifySolanaMesh(t, tx, hash, fee);
}
