// Pages is staged separately from the SDK. The wallet-proof tests exercise both sides of this message format.
function sunriseHistoryMessage(origin: string, wallet: string, issued: number): string {
  return [
    'View my Sunrise stock order history in Ophis',
    'Site: ' + origin,
    'Network: Solana mainnet',
    'Wallet: ' + wallet,
    'Issued: ' + new Date(issued).toISOString(),
    'Read-only access for two minutes.',
  ].join('\n');
}

const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function publicKey(address: string): Uint8Array<ArrayBuffer> {
  const digits = [...address].map((c) => alphabet.indexOf(c));
  if (digits.length < 32 || digits.length > 44 || digits.includes(-1))
    throw Error('Invalid wallet');
  let n = digits.reduce((value, digit) => value * 58n + BigInt(digit), 0n);
  const bytes = new Uint8Array(32);
  let i = bytes.length;
  while (n && i) {
    bytes[--i] = Number(n & 255n);
    n >>= 8n;
  }
  if (n || i !== (address.match(/^1*/)?.[0].length ?? 0)) throw Error('Invalid wallet length');
  return bytes;
}

export async function verifiesSunriseHistory(
  origin: string,
  wallet: string,
  issued: unknown,
  signature: unknown,
): Promise<boolean> {
  if (
    typeof issued !== 'number' ||
    !Number.isSafeInteger(issued) ||
    issued > Date.now() + 5000 ||
    issued <= Date.now() - 120_000 ||
    typeof signature !== 'string' ||
    !/^[a-f0-9]{128}$/.test(signature)
  )
    return false;
  try {
    const key = await crypto.subtle.importKey('raw', publicKey(wallet), 'Ed25519', false, [
      'verify',
    ]);
    const bytes = Uint8Array.from(signature.match(/../g)!, (byte) => parseInt(byte, 16));
    const message = new TextEncoder().encode(sunriseHistoryMessage(origin, wallet, issued));
    return await crypto.subtle.verify('Ed25519', key, bytes, message);
  } catch {
    return false;
  }
}
