import {
  blockhash,
  decompileTransactionMessage,
  getAddressDecoder,
  getAddressEncoder,
  getBase64Decoder,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  getTransactionEncoder,
  type Address,
  type AddressesByLookupTableAddress,
  type TransactionMessageBytesBase64,
  type V0CompiledTransactionMessage,
} from '@solana/kit';
import {
  atoms,
  key,
  record,
  request,
  OphisSolanaHttpError,
  readJitoTip,
  JITO_MARKER,
  readNativeProtocolFee,
} from './api.js';
import { checkAtomicInstructions, sameBytes } from './atomic-instructions.js';
import { checkedQuoteOrderInput } from './checked-quote-order.js';
import { fetchOphisWalletSwapCosts } from './holdings.js';
import { prepareOphisSolanaOrder } from './index.js';
import { matchingRpc } from './local-rpc.js';

import {
  SOLANA_NATIVE_ASSET,
  TOKEN_PROGRAM_ADDRESS,
  TOKEN_2022_PROGRAM_ADDRESS,
} from './tokens.js';
import { sendWalletBytes, signProtectedSwap } from './wallet.js';

type Rpc = Awaited<ReturnType<typeof matchingRpc>>;
const confirmed = { commitment: 'confirmed' } as const;

async function resolveTables(
  rpc: Rpc,
  message: V0CompiledTransactionMessage,
): Promise<AddressesByLookupTableAddress> {
  const tables = (message.addressTableLookups ?? []).map((lookup) => lookup.lookupTableAddress);
  if (tables.length === 0) return {};
  if (tables.length > 16 || new Set(tables).size !== tables.length)
    throw Error('Invalid swap lookup tables');
  const accounts = await rpc
    .getMultipleAccounts(tables, {
      ...confirmed,
      encoding: 'base64',
      dataSlice: { offset: 0, length: 8248 },
    })
    .send();
  const result: Record<string, Address[]> = {};
  for (const [index, table] of tables.entries()) {
    const account = accounts.value[index];
    if (!account || account.owner !== 'AddressLookupTab1e1111111111111111111111111')
      throw Error('Invalid lookup table owner');
    const raw = getBase64Encoder().encode(account.data[0]);
    if (
      raw.length < 56 ||
      raw.length > 8248 ||
      (raw.length - 56) % 32 !== 0 ||
      !sameBytes(raw.slice(0, 4), Uint8Array.of(1, 0, 0, 0)) ||
      !raw.slice(4, 12).every((byte) => byte === 255)
    )
      throw Error('Invalid lookup table data');
    const keys: Address[] = [];
    for (let offset = 56; offset < raw.length; offset += 32)
      keys.push(getAddressDecoder().decode(raw.slice(offset, offset + 32)));
    result[table] = keys;
  }
  return result;
}

type Review = Parameters<typeof checkedQuoteOrderInput>[0];

export async function prepareOphisWalletAtomicSwap(
  input: Review & { api: string; rpc: string; genesis: string },
) {
  const { quote, programAddress, api, genesis } = input;
  const { solver, routeProgram } = quote;
  const owner = input.owner.address;
  const nativeSell = input.sellFromNativeSol ?? quote.sellFromNativeSol ?? false;
  if (
    quote.executionMode !== 'walletAtomic' ||
    (quote.sellFromNativeSol !== undefined && nativeSell !== quote.sellFromNativeSol) ||
    !solver ||
    !routeProgram ||
    solver === owner ||
    quote.id === null ||
    input.payer ||
    quote.quote.kind !== 'sell' ||
    quote.quote.partiallyFillable ||
    (quote.quote.receiver && quote.quote.receiver !== owner)
  )
    throw Error('Request a fresh wallet-paid swap quote.');
  const feeTerms = quote.quote.nativeProtocolFee;
  if (!feeTerms) throw Error('Request a fresh swap quote with a protocol fee in SOL.');
  const checkedOrder = checkedQuoteOrderInput({ ...input, sellFromNativeSol: nativeSell });
  const [costs, rpc] = await Promise.all([
    fetchOphisWalletSwapCosts(input.rpc, genesis, owner, quote.quote.buyToken, nativeSell, 2, {
      solver,
      sellMint: quote.quote.sellToken,
      sellProgram: input.sellProgram,
      buyProgram: input.buyProgram,
    }),
    matchingRpc(input.rpc, genesis),
  ]);
  const order = await prepareOphisSolanaOrder({
    ...checkedOrder,
    temporaryNativeRent: nativeSell ? costs.nativeWrapRent : undefined,
  });
  const response = await request(api, 'api/v1/market/prepare', {
    quoteId: quote.id,
    owner,
    minimumBuyAmount: String(order.intent.buyAmount),
    appData: quote.quote.appData,
  });
  const packet = record(response);
  const jitoTip = readJitoTip(packet.jitoTip);
  if (
    jitoTip?.recipient !== quote.jitoTip?.recipient ||
    jitoTip?.lamports !== quote.jitoTip?.lamports ||
    (jitoTip && genesis !== '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d')
  )
    throw Error('Prepared swap does not match the reviewed protection.');
  const preparedFee = readNativeProtocolFee(packet.nativeProtocolFee);
  if (
    preparedFee.rateLamports !== feeTerms.rateLamports ||
    preparedFee.rateBuyAtoms !== feeTerms.rateBuyAtoms ||
    preparedFee.estimatedLamports !== feeTerms.estimatedLamports ||
    preparedFee.maxLamports !== feeTerms.maxLamports ||
    packet.executionMode !== 'walletAtomic' ||
    packet.quoteId !== quote.id ||
    packet.orderUid !== order.uid ||
    packet.solver !== solver ||
    typeof packet.transaction !== 'string' ||
    packet.transaction.length > 1644
  )
    throw Error('Prepared swap does not match the reviewed quote.');
  const lastValidBlockHeight = BigInt(atoms(packet.lastValidBlockHeight, true));
  const hash = blockhash(key(packet.blockhash));
  const bytes = Uint8Array.from(getBase64Encoder().encode(packet.transaction));
  const tx = getTransactionDecoder().decode(bytes);
  const compiled = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  const signature = tx.signatures[solver];
  if (
    bytes.length > 1232 ||
    !sameBytes(bytes, getTransactionEncoder().encode(tx)) ||
    compiled.version !== 0 ||
    compiled.lifetimeToken !== hash ||
    compiled.header.numSignerAccounts !== 2 ||
    compiled.header.numReadonlySignerAccounts !== 0 ||
    (jitoTip &&
      (!compiled.staticAccounts.includes(jitoTip.recipient) ||
        !compiled.staticAccounts.includes(JITO_MARKER))) ||
    compiled.staticAccounts[0] !== owner ||
    compiled.staticAccounts[1] !== solver ||
    tx.signatures[owner] !== null ||
    !signature
  )
    throw Error('Unexpected swap payer, solver, or transaction format.');
  const signer = await crypto.subtle.importKey(
    'raw',
    Uint8Array.from(getAddressEncoder().encode(solver)),
    'Ed25519',
    false,
    ['verify'],
  );
  if (
    !(await crypto.subtle.verify(
      'Ed25519',
      signer,
      Uint8Array.from(signature),
      Uint8Array.from(tx.messageBytes),
    ))
  )
    throw Error('The winning solver signature is invalid.');
  const [tables, fee, tip, walletAccounts] = await Promise.all([
    resolveTables(rpc, compiled),
    rpc
      .getFeeForMessage(
        getBase64Decoder().decode(tx.messageBytes) as TransactionMessageBytesBase64,
        confirmed,
      )
      .send(),
    rpc.getEpochInfo(confirmed).send(),
    Promise.all(
      [TOKEN_PROGRAM_ADDRESS, TOKEN_2022_PROGRAM_ADDRESS].map((programId) =>
        rpc
          .getTokenAccountsByOwner(owner, { programId }, { ...confirmed, encoding: 'jsonParsed' })
          .send(),
      ),
    ),
  ]);
  if (
    tip.blockHeight == null ||
    lastValidBlockHeight <= tip.blockHeight ||
    lastValidBlockHeight > tip.blockHeight + 300n
  )
    throw Error('This swap expired. Get a fresh quote.');
  if (
    fee.value === null ||
    BigInt(atoms(packet.networkFeeLamports, true)) !== fee.value ||
    fee.value !== costs.networkFee ||
    BigInt(atoms(packet.orderRentLamports)) !== costs.orderRent ||
    BigInt(atoms(packet.nativeWrapRentLamports)) !== costs.nativeWrapRent ||
    BigInt(atoms(packet.solverInputRentLamports ?? '0')) !== costs.solverInputRent ||
    BigInt(atoms(packet.tokenAccountRentLamports)) !== costs.tokenAccountRent
  )
    throw Error('Wallet network fees or account deposits changed. Get a fresh quote.');
  const message = decompileTransactionMessage(compiled, {
    addressesByLookupTableAddress: tables,
    lastValidBlockHeight,
  });
  const walletTokenAccounts = new Set(
    walletAccounts.flatMap((list) => list.value.map((account) => account.pubkey)),
  );
  await checkAtomicInstructions({
    program: programAddress,
    solver,
    routeProgram,
    order,
    instructions: message.instructions,
    walletTokenAccounts,
    sellProgram: input.sellProgram,
    buyProgram: input.buyProgram ?? TOKEN_PROGRAM_ADDRESS,
    nativeFee: feeTerms,
    jitoTip,
    temporaryNativeSource: nativeSell,
    temporarySolverInput: costs.solverInputRent > 0n,
    requiredReceiveAta: costs.tokenAccountRent > 0n ? order.intent.buyTokenAccount : undefined,
  });
  if (jitoTip) {
    if (new URL(api).protocol !== 'https:') throw Error('Protected swaps require HTTPS.');
    const proceeds = quote.quote.buyToken === SOLANA_NATIVE_ASSET ? order.intent.buyAmount : 0n;
    const remainingFee =
      BigInt(feeTerms.maxLamports) - proceeds - costs.nativeWrapRent - costs.solverInputRent;
    const required =
      costs.reserve +
      BigInt(jitoTip.lamports) +
      (remainingFee > 0n ? remainingFee : 0n) +
      (nativeSell ? order.intent.sellAmount : 0n);
    if ((await rpc.getBalance(owner, confirmed).send()).value < required)
      throw Error('Insufficient SOL for the protected swap, fees and account deposits.');
  }
  const reviewDeadline = Math.min(Date.parse(quote.expiration), order.intent.validTo * 1000);
  return {
    order,
    costs: jitoTip ? { ...costs, reserve: costs.reserve + BigInt(jitoTip.lamports) } : costs,
    blockhash: hash,
    lastValidBlockHeight,
    async send(connection: Parameters<typeof sendWalletBytes>[0]) {
      if (
        connection.account.address !== owner ||
        !(await rpc.isBlockhashValid(hash, confirmed).send()).value ||
        Date.now() >= reviewDeadline
      )
        throw Error('This swap expired or the wallet changed. Get a fresh quote.');
      if (!jitoTip) return sendWalletBytes(connection, bytes.slice());
      if (connection.chain !== 'solana:mainnet')
        throw Error('Protected swap wallet network mismatch.');
      if (!connection.onBeforeBroadcast) throw Error('Protected swaps require a pending receipt.');
      const signed = await signProtectedSwap(connection, bytes);
      if (
        Date.now() >= reviewDeadline ||
        !(await rpc.isBlockhashValid(hash, confirmed).send()).value
      )
        throw Error('This swap expired during signing. Get a fresh quote.');
      await connection.onBeforeBroadcast(signed.signature);
      const submit = () =>
        request(api, 'api/v1/market/submit', {
          quoteId: quote.id,
          transaction: signed.transaction,
        });
      let result: unknown;
      try {
        result = await submit();
      } catch (error) {
        const retryable =
          error instanceof OphisSolanaHttpError
            ? error.status === 429 || error.status >= 500
            : error instanceof TypeError ||
              (error instanceof DOMException && error.name === 'TimeoutError');
        if (!retryable) throw error;
        await new Promise((resolve) => setTimeout(resolve, 1100));
        if (
          Date.now() >= reviewDeadline ||
          !(await rpc.isBlockhashValid(hash, confirmed).send()).value
        )
          throw error;
        result = await submit();
      }
      const submission = record(result);
      if (
        submission.signature !== signed.signature ||
        typeof submission.bundleId !== 'string' ||
        !/^[0-9a-f]{64}$/i.test(submission.bundleId)
      )
        throw Error('Check the original protected swap receipt.');
      return signed.signature;
    },
  };
}
