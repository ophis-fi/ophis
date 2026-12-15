import {
  address,
  getBase58Decoder,
  getBase64EncodedWireTransaction,
  getBase64Decoder,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getCompiledTransactionMessageEncoder,
  getPublicKeyFromAddress,
  getTransactionDecoder,
  getTransactionSizeLimit,
  verifySignature,
} from '@solana/kit';

import type { OphisSolanaWallet, OphisSolanaWalletAccount } from './wallet.js';

export class SunriseQuoteExpiredError extends Error {}

/** Checks the v1 envelope only. The RFQ instruction terms need independent verification before signing. */
export function inspectSunriseTransaction(encoded: string, trader: string, expiresAt: string) {
  const payer = address(trader);
  const expiry = Date.parse(expiresAt);
  function checkCurrent(connected: string | undefined): void {
    if (connected !== payer) throw Error('Sunrise wallet changed');
    if (!Number.isFinite(expiry) || expiry <= Date.now())
      throw new SunriseQuoteExpiredError('Sunrise quote expired');
  }
  checkCurrent(trader);
  if (typeof encoded !== 'string' || !encoded || encoded.length > 4 * Math.ceil(4096 / 3))
    throw Error('Invalid Sunrise packet size');
  const bytes = getBase64Encoder().encode(encoded);
  const decoder = getTransactionDecoder();
  const tx = decoder.decode(bytes);
  const message = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  if (
    bytes.length > getTransactionSizeLimit(tx) ||
    getBase64EncodedWireTransaction(tx) !== encoded ||
    message.version !== 1 ||
    !message.numInstructions ||
    message.staticAccounts[0] !== payer ||
    tx.signatures[payer] !== null
  )
    throw Error('Expected an unsigned v1 trader slot and a matching fee payer');
  const canonicalMessage = getCompiledTransactionMessageEncoder().encode(message);
  if (
    canonicalMessage.length !== tx.messageBytes.length ||
    !canonicalMessage.every((b, i) => b === tx.messageBytes[i])
  )
    throw Error('Invalid Sunrise message encoding');

  return {
    signerAddresses: Object.keys(tx.signatures),
    checkCurrent,
    async checkWalletResult(
      wire: Uint8Array,
      currentTrader: () => string | undefined,
    ): Promise<string> {
      checkCurrent(currentTrader());
      if (wire.length !== bytes.length) throw Error('Wallet changed the Sunrise transaction');
      const signed = decoder.decode(Uint8Array.from(wire));
      const signature = signed.signatures[payer];
      if (!signature) throw Error('Missing Sunrise trader signature');
      // Removing only the trader signature must reproduce the exact original packet, including other signers.
      const original = { ...signed, signatures: { ...signed.signatures, [payer]: null } };
      if (
        getBase64EncodedWireTransaction(original) !== encoded ||
        getBase64EncodedWireTransaction(signed) !== getBase64Decoder().decode(wire)
      )
        throw Error('Wallet changed the Sunrise transaction');
      if (
        !(await verifySignature(
          await getPublicKeyFromAddress(payer),
          signature,
          signed.messageBytes,
        ))
      )
        throw Error('Invalid Sunrise trader signature');
      checkCurrent(currentTrader());
      return getBase58Decoder().decode(signature);
    },
  };
}

export interface SunriseQuotePacket {
  quoteId: string;
  routeName: string;
  providerRequestId?: string;
  unsignedTransaction: string;
  expiresAt: string;
}

export function checkQuoteIds({ quoteId, routeName, providerRequestId }: SunriseQuotePacket): void {
  const validId = (id: string) => typeof id === 'string' && /^[!-~]{1,256}$/.test(id);
  if (
    routeName !== 'rfq-fill' ||
    !validId(quoteId) ||
    (providerRequestId !== undefined && !validId(providerRequestId))
  )
    throw Error('Invalid Sunrise execution identifiers');
}

/** Used after a user reviews a quote. The protocol-specific verifier must check the intended order. */
export async function signReviewedSunriseQuote(input: {
  quote: SunriseQuotePacket;
  wallet: OphisSolanaWallet;
  account: OphisSolanaWalletAccount;
  currentTrader(): string | undefined;
  verifyOrderTerms(quote: Readonly<SunriseQuotePacket>): Promise<boolean>;
}): Promise<{ quote: Readonly<SunriseQuotePacket>; walletPacket: Uint8Array }> {
  const { wallet, account, currentTrader } = input;
  const quote = Object.freeze({ ...input.quote });
  checkQuoteIds(quote);
  const review = inspectSunriseTransaction(
    quote.unsignedTransaction,
    account.address,
    quote.expiresAt,
  );
  const signing = wallet.features['solana:signTransaction'];
  if (
    !signing?.supportedTransactionVersions?.includes(1) ||
    !wallet.chains.includes('solana:mainnet') ||
    typeof signing.signTransaction !== 'function'
  )
    throw Error('A Solana mainnet wallet with v1 sign-only support is required');
  function connectedAccount(): OphisSolanaWalletAccount {
    review.checkCurrent(currentTrader());
    const live = wallet.accounts.find((a) => a.address === account.address);
    if (
      wallet.features['solana:signTransaction'] !== signing ||
      !signing?.supportedTransactionVersions?.includes(1) ||
      !wallet.chains.includes('solana:mainnet') ||
      !live ||
      !live.chains.includes('solana:mainnet') ||
      !live.features.includes('solana:signTransaction') ||
      getBase58Decoder().decode(live.publicKey) !== account.address
    )
      throw Error('Sunrise wallet changed');
    return live;
  }
  connectedAccount();
  if (
    typeof input.verifyOrderTerms !== 'function' ||
    (await input.verifyOrderTerms(quote)) !== true
  )
    throw Error('Unverified Sunrise order terms');
  const outputs = await signing.signTransaction({
    account: connectedAccount(),
    chain: 'solana:mainnet',
    transaction: Uint8Array.from(getBase64Encoder().encode(quote.unsignedTransaction)),
  });
  const bytes = outputs[0]?.signedTransaction;
  if (outputs.length !== 1 || !(bytes instanceof Uint8Array))
    throw Error('Invalid Sunrise wallet response');
  const signed = Uint8Array.from(bytes);
  await review.checkWalletResult(signed, () => connectedAccount().address);
  return { quote, walletPacket: signed };
}

/** Prepare an immutable execution request from the original quote and the wallet-returned packet.
 * The caller must already have verified the RFQ's instruction terms before prompting the wallet.
 */
export async function prepareSunriseExecution<T>(input: {
  quote: SunriseQuotePacket;
  trader: string;
  walletPacket: Uint8Array;
  currentTrader(): string | undefined;
  remember(transaction: string): void | Promise<void>;
  send(body: string, transaction: string): Promise<T>;
}) {
  const { quote, trader, walletPacket, currentTrader, remember, send } = input;
  const { quoteId, routeName, providerRequestId } = quote;
  checkQuoteIds(quote);
  const review = inspectSunriseTransaction(quote.unsignedTransaction, trader, quote.expiresAt);
  const signed = Uint8Array.from(walletPacket);
  const transaction = await review.checkWalletResult(signed, currentTrader);
  const body = JSON.stringify({
    quoteId,
    routeName,
    providerRequestId,
    signedTransaction: getBase64Decoder().decode(signed),
  });
  let pending: Promise<T> | undefined;
  return {
    transaction,
    submit(): Promise<T> {
      // Repeated clicks share the same wallet approval, including after a lost response.
      return (pending ??= Promise.resolve().then(async () => {
        try {
          review.checkCurrent(currentTrader());
          await remember(transaction);
          review.checkCurrent(currentTrader());
        } catch (error) {
          pending = undefined;
          throw error;
        }
        return send(body, transaction);
      }));
    },
  };
}
