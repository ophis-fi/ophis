import { keccak256, toUtf8Bytes } from 'ethers';
import { buildOphisOrderMetadata, deterministicStringify } from '@ophis/sdk';

export async function buildAppData(
  chainId: number,
  owner: `0x${string}`,
  referralCode?: string,
) {
  const input = buildOphisOrderMetadata({ chainId, referralCode: referralCode || undefined, signer: owner });
  // Preserve the document version previously emitted by @cowprotocol/app-data 2.5.1.
  const fullAppData = deterministicStringify({ ...input, version: '1.3.0' });
  return { fullAppData, appDataHash: keccak256(toUtf8Bytes(fullAppData)) };
}
