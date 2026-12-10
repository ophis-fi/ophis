import { address } from '@solana/kit';
import {
  checkQuoteIds,
  inspectSunriseTransaction,
  prepareSunriseExecution,
  type SunriseQuotePacket,
} from './sunrise.js';

type ApprovedOrder = {
  trader: string;
  inputMint: string;
  outputMint: string;
  inputAmount: string;
  quote: SunriseQuotePacket;
};

const encoder = new TextEncoder();
const purpose = encoder.encode('ophis/sunrise/rfq-approval/v1');

/** The key belongs to Ophis. Only the server creates tickets from verified provider quotes. */
export async function sealSunriseApproval(
  key: CryptoKey,
  order: ApprovedOrder,
  verifyOrderTerms: (order: Readonly<ApprovedOrder>) => Promise<boolean>,
): Promise<string> {
  const snapshot = Object.freeze({ ...order, quote: Object.freeze({ ...order.quote }) });
  if (
    address(snapshot.inputMint) === address(snapshot.outputMint) ||
    !/^[1-9]\d{0,19}$/.test(snapshot.inputAmount) ||
    BigInt(snapshot.inputAmount) > 0xffffffffffffffffn
  )
    throw Error('Invalid Sunrise order input');
  checkQuoteIds(snapshot.quote);
  const review = inspectSunriseTransaction(
    snapshot.quote.unsignedTransaction,
    snapshot.trader,
    snapshot.quote.expiresAt,
  );
  if (typeof verifyOrderTerms !== 'function' || (await verifyOrderTerms(snapshot)) !== true)
    throw Error('Unverified Sunrise order terms');
  review.checkCurrent(snapshot.trader);
  const bytes = encoder.encode(JSON.stringify(snapshot));
  if (bytes.length > 10_000) throw Error('Sunrise approval is too large');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: purpose },
    key,
    bytes,
  );
  review.checkCurrent(snapshot.trader);
  return btoa(String.fromCharCode(...iv, ...new Uint8Array(ciphertext)));
}

/** Recheck the trader signature against the server's copy before handing bytes to the execute transport. */
export async function restoreSunriseSubmission<T>(input: {
  key: CryptoKey;
  ticket: string;
  trader: string;
  walletPacket: Uint8Array;
  remember(tx: string): void | Promise<void>;
  send(body: string, tx: string): Promise<T>;
}) {
  const { key, ticket, trader, remember, send } = input;
  if (!(input.walletPacket instanceof Uint8Array) || input.walletPacket.length > 4096)
    throw Error('Invalid Sunrise wallet packet size');
  const walletPacket = Uint8Array.from(input.walletPacket);
  let order: ApprovedOrder;
  try {
    if (typeof ticket !== 'string' || ticket.length < 40 || ticket.length > 13_400) throw Error();
    const wire = Uint8Array.from(atob(ticket), (c) => c.charCodeAt(0));
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: wire.subarray(0, 12), additionalData: purpose },
      key,
      wire.subarray(12),
    );
    order = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plaintext));
    if (order.trader !== trader) throw Error();
  } catch {
    throw Error('Invalid Sunrise approval ticket');
  }
  return prepareSunriseExecution({
    quote: order.quote,
    trader,
    walletPacket,
    currentTrader: () => trader,
    remember,
    send,
  });
}
