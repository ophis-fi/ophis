import {
  signCheckedTransaction,
  type OphisSolanaWallet,
  type OphisSolanaWalletAccount,
} from '../wallet.js';
import { prepareMesh, relayMesh } from './solana.js';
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
  check: () => void | Promise<void>,
  record: (signature: string) => void | Promise<void>,
) {
  const t = { ...input };
  if (t.fromSolana !== true) throw Error('A Solana send must originate on Solana.');
  const quote = await prepareMesh(t);
  if (!quote || quote.fee !== fee || connection.account.address !== t.solana)
    throw Error('Solana account or delivery fee changed. Review again.');
  await check();
  const signed = await signCheckedTransaction(
    { ...connection, chain: 'solana:mainnet' },
    quote.wire,
    1,
  );
  await relayMesh(signed, check, record);
}
