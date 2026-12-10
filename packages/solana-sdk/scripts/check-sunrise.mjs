import { generateKeyPair, getAddressFromPublicKey } from '@solana/kit';
import { readLimitedBody } from '../../../functions/_shared/readLimitedBody.ts';
import { inspectSunriseTransaction } from '../dist/sunrise.js';

const usdc = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const stock = 'SPCXxcqXj6e5dJDVNovHN8744zkbhM2bYudU45BimGb';

async function main() {
  const key = process.env.SUNRISE_API_KEY;
  if (!key) throw Error('Set SUNRISE_API_KEY in the server environment');
  const trader = await getAddressFromPublicKey((await generateKeyPair()).publicKey);
  for (const [side, fromToken, toToken, fromAmount] of [
    ['Buy', usdc, stock, '100000000'],
    ['Sell', stock, usdc, '1000000'],
  ]) {
    const response = await fetch('https://api.sunrise.xyz/v1/quotes', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
      headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
      body: JSON.stringify({ fromAddress: trader, fromToken, toToken, fromAmount }),
    });
    if (!response.ok) throw Error(side + ' quote HTTP ' + response.status);
    let result;
    try {
      result = JSON.parse(await readLimitedBody(response, 1_000_000));
    } catch {
      throw Error(side + ' quote was unreadable');
    }
    const quotes = result?.data?.quotes;
    if (!Array.isArray(quotes)) throw Error(side + ' quote list was unreadable');
    const q = quotes.find((row) => row?.routeName === 'rfq-fill');
    if (result.success !== true || !q) throw Error(side + ' RFQ unavailable');
    if (
      q.fromToken !== fromToken ||
      q.toToken !== toToken ||
      typeof q.fromAmount !== 'string' ||
      typeof q.toAmount !== 'string' ||
      !/^[1-9]\d{0,19}$/.test(q.fromAmount) ||
      !/^[1-9]\d{0,19}$/.test(q.toAmount) ||
      BigInt(q.toAmount) > 0xffffffffffffffffn ||
      BigInt(q.fromAmount) > BigInt(fromAmount) ||
      (side === 'Sell' && q.fromAmount !== fromAmount)
    )
      throw Error(side + ' quote amount or mint mismatch');
    try {
      const packet = inspectSunriseTransaction(q.unsignedTransaction, trader, q.expiresAt);
      console.log(
        `${side} RFQ checked, v1, trader is fee payer, ${packet.signerAddresses.length} signer slots`,
      );
    } catch {
      throw Error(side + ' packet failed envelope or expiry validation');
    }
  }
}

main().catch((error) => {
  // Avoid printing provider payloads, wallet data or the Authorization header.
  console.error(error instanceof Error ? error.message : 'Sunrise check failed');
  process.exitCode = 1;
});
