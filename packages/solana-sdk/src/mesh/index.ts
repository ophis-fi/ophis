import {
  signCheckedTransaction,
  type OphisSolanaWallet,
  type OphisSolanaWalletAccount,
} from '../wallet.js';
import { prepareMesh, rpc } from './solana.js';
import { type MeshTransfer } from './route.js';
export { MESH_POOLS, meshTerms, meshPeer, type MeshTransfer, type MeshChain } from './route.js';
export { solanaMeshReceipt, checkMeshSignature } from './receipt.js';

export async function quoteSolanaMesh(t: MeshTransfer) {
  return (await prepareMesh({ ...t }))?.fee;
}

export async function sendSolanaMesh(
  input: MeshTransfer,
  fee: bigint,
  connection: { wallet: OphisSolanaWallet; account: OphisSolanaWalletAccount },
  check: () => void,
  record: (signature: string) => void,
) {
  const t = { ...input };
  const quote = await prepareMesh(t);
  if (!quote || quote.fee !== fee || connection.account.address !== t.solana)
    throw Error('Solana account or delivery fee changed. Review again.');
  check();
  const signed = await signCheckedTransaction(
    { ...connection, chain: 'solana:mainnet' },
    quote.wire,
    1,
  );
  check();
  record(signed.signature);
  const returned = await rpc<string>('sendTransaction', [
    signed.transaction,
    {
      encoding: 'base64',
      skipPreflight: false,
      preflightCommitment: 'confirmed',
      maxRetries: 0,
    },
  ]);
  if (returned !== signed.signature)
    throw Error('Unexpected signature. Check your Solana transaction history.');
}
