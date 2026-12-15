import {
  address,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
} from '@solana/kit';
import {
  ASSOCIATED_TOKEN_PROGRAM_ADDRESS as ataProgram,
  findAssociatedTokenPda,
} from '@solana-program/token';
import {
  TOKEN_2022_PROGRAM_ADDRESS as stockProgram,
  TOKEN_PROGRAM_ADDRESS as usdcProgram,
  SOLANA_NATIVE_ASSET as system,
} from './tokens.ts';
import { signReviewedSunriseQuote, type SunriseQuotePacket } from './sunrise.ts';

const usdc = address('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
const program = 'HqJ8ToyS6dqZiaMX51CTm1H6tzi6aVJ7DE4ERnGXzQHG';
const config = '5ZcW1PTradHvcHwFjcaasmRFxH9RPN4tA79RMABM8zDt';
const buyMarket = 'AAdZnnTzJqGZyESYfBRqVQvX56navHSiYaous1LBiaLM';
const sellMarket = 'CNRKELjYDm2T2LahkVLPjrDS4u3fQ7AG4o8w1JktTHZU';
const settlementOwner = '2nGVsJN3tTUCEDm9KUaM91nj2xoPU8y1anmzKmb9eHfG';
const memo = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';

export interface SunriseTerms {
  trader: string;
  mint: string;
  direction: 'buy' | 'sell';
  fromAmount: string;
  toAmount: string;
  multiplier: number;
}

function check(valid: unknown): asserts valid {
  if (!valid) throw Error('Unsupported Sunrise order terms');
}

// Only the observed v1 no-fee orders with an in-packet fill. Never infer approval
// for an order that opens without a matching fill or uses different instructions.
export async function reviewSunriseTerms(
  quote: SunriseQuotePacket,
  terms: SunriseTerms,
): Promise<bigint> {
  const { trader, mint, direction, fromAmount, toAmount, multiplier } = terms;
  const buy = direction === 'buy';
  check(buy || direction === 'sell');
  check(
    quote.routeName === 'rfq-fill' &&
      Date.parse(quote.expiresAt) > Date.now() &&
      Date.parse(quote.expiresAt) <= Date.now() + 15000,
  );
  for (const amount of [fromAmount, toAmount])
    check(/^[1-9]\d{0,19}$/.test(amount) && BigInt(amount) <= 0xffffffffffffffffn);
  const tx = getTransactionDecoder().decode(getBase64Encoder().encode(quote.unsignedTransaction));
  const msg = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  check(msg.version === 1 && msg.numInstructions === (buy ? 3 : 6));
  const keys = msg.staticAccounts;
  const [payer, order, maker] = keys;
  check(
    payer === trader &&
      order &&
      maker &&
      keys.length === (buy ? 20 : 22) &&
      new Set(keys).size === keys.length,
  );
  check(
    msg.header.numSignerAccounts === 3 &&
      msg.header.numReadonlySignerAccounts === 1 &&
      msg.header.numReadonlyNonSignerAccounts === (buy ? 11 : 12) &&
      Object.values(tx.signatures).every((s) => s === null),
  );
  const priorityFee = msg.configValues[0]?.value;
  check(
    msg.configMask === 15 &&
      typeof priorityFee === 'bigint' &&
      priorityFee <= 40000n &&
      msg.configValues[1]?.value === 400000 &&
      msg.configValues[2]?.value === 67108864,
  );

  const first = buy ? 0 : 1;
  const escrowIndex = msg.instructionPayloads[first]?.instructionAccountIndices[13];
  const escrow = escrowIndex === undefined ? undefined : keys[escrowIndex];
  check(escrow && escrowIndex !== undefined && escrowIndex >= (buy ? 9 : 10));
  const stock = address(mint);
  const ata = async (owner: string, isStock: boolean) =>
    (
      await findAssociatedTokenPda({
        owner: address(owner),
        mint: isStock ? stock : usdc,
        tokenProgram: isStock ? stockProgram : usdcProgram,
      })
    )[0];
  const [userStock, userUsdc, makerStock, makerUsdc, escrowStock, escrowUsdc, settlement] =
    await Promise.all([
      ata(payer, true),
      ata(payer, false),
      ata(maker, true),
      ata(maker, false),
      ata(escrow, true),
      ata(escrow, false),
      buy ? undefined : ata(settlementOwner, true),
    ]);
  const writable = [userStock, userUsdc, makerStock, makerUsdc, escrowStock, escrowUsdc];
  if (settlement) writable.push(settlement);
  check(writable.every((a) => keys.indexOf(a) >= 3 && keys.indexOf(a) < 3 + writable.length));
  const used = new Set<string>();
  const instruction = (index: number, id: string, accounts: string[], size: number) => {
    const header = msg.instructionHeaders[index];
    const payload = msg.instructionPayloads[index];
    check(
      header &&
        payload &&
        keys[header.programAccountIndex] === id &&
        header.numInstructionDataBytes === size,
    );
    check(
      header.numInstructionAccounts === accounts.length &&
        payload.instructionAccountIndices.every((k, i) => keys[k] === accounts[i]),
    );
    used.add(id);
    accounts.forEach((a) => used.add(a));
    return new DataView(Uint8Array.from(payload.instructionData).buffer);
  };
  const parties = [
    stock,
    usdc,
    buy ? buyMarket : sellMarket,
    maker,
    maker,
    makerStock,
    makerUsdc,
    payer,
    userStock,
    userUsdc,
    order,
    escrow,
    escrowUsdc,
    escrowStock,
  ];
  const open = instruction(
    first,
    program,
    [
      config,
      payer,
      ...parties,
      maker,
      makerUsdc,
      makerStock,
      stockProgram,
      usdcProgram,
      ataProgram,
      system,
    ],
    66,
  );
  check(open.getBigUint64(0) === 0x4e2f3af51cf314c6n && open.getUint8(8) === (buy ? 0 : 1));
  const stockAmount = BigInt(buy ? toAmount : fromAmount);
  const usdcAmount = BigInt(buy ? fromAmount : toAmount);
  check(open.getBigUint64(9, true) === stockAmount && open.getBigUint64(25, true) === usdcAmount);
  check(
    open.getBigUint64(17, true) === 1n &&
      open.getBigUint64(33, true) === 1n &&
      open.getUint8(57) === 1 &&
      open.getBigUint64(58) === 0n,
  );
  const low = open.getFloat64(41, true);
  const high = open.getFloat64(49, true);
  check(
    low >= 1 &&
      typeof multiplier === 'number' &&
      low <= multiplier &&
      multiplier <= high &&
      high <= 2 &&
      high - low <= 0.00001 &&
      stockAmount <= BigInt(Number.MAX_SAFE_INTEGER),
  );
  const fill = instruction(
    first + 2,
    program,
    [
      config,
      payer,
      maker,
      payer,
      ...parties,
      program,
      program,
      program,
      stockProgram,
      usdcProgram,
      ataProgram,
      memo,
      system,
    ],
    8,
  );
  check(fill.getBigUint64(0) === (buy ? 0xc74b66f729eec29an : 0xe8a2402f21eb4612n));
  if (settlement) {
    check(
      instruction(0, ataProgram, [payer, userUsdc, payer, usdc, system, usdcProgram], 1).getUint8(
        0,
      ) === 1,
    );
    check(
      instruction(
        4,
        ataProgram,
        [payer, settlement, settlementOwner, stock, system, stockProgram],
        1,
      ).getUint8(0) === 1,
    );
    const stableTransfer = instruction(2, usdcProgram, [makerUsdc, usdc, escrowUsdc, maker], 10);
    check(
      stableTransfer.getUint8(0) === 12 &&
        stableTransfer.getUint8(9) === 6 &&
        stableTransfer.getBigUint64(1, true) === usdcAmount,
    );
  }
  const transfer = instruction(
    buy ? 1 : 5,
    stockProgram,
    [makerStock, stock, settlement ?? escrowStock, maker],
    10,
  );
  const raw = transfer.getBigUint64(1, true);
  check(transfer.getUint8(0) === 12 && transfer.getUint8(9) === 6 && raw > 0n);
  check(
    raw >= BigInt(Math.floor(Number(stockAmount) / multiplier)) &&
      raw <= BigInt(Math.ceil(Number(stockAmount) / multiplier)),
  );
  check(used.size === keys.length && keys.every((k) => used.has(k)));
  return priorityFee;
}

export function signSunriseStockOrder(
  input: Omit<Parameters<typeof signReviewedSunriseQuote>[0], 'verifyOrderTerms'> & {
    terms: SunriseTerms;
    priority: bigint;
  },
) {
  const { terms, priority, ...walletOrder } = input;
  return signReviewedSunriseQuote({
    ...walletOrder,
    verifyOrderTerms: async (quote) => (await reviewSunriseTerms(quote, terms)) === priority,
  });
}
