/** The origin, wallet and timestamp bind this short-lived read request to one site and account. */
export function sunriseHistoryMessage(origin: string, wallet: string, issued: number): string {
  return [
    'View my Sunrise stock order history in Ophis',
    'Site: ' + origin,
    'Network: Solana mainnet',
    'Wallet: ' + wallet,
    'Issued: ' + new Date(issued).toISOString(),
    'Read-only access for two minutes.',
  ].join('\n');
}
