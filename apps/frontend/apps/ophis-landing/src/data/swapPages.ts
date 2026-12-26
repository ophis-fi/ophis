import { EVM_CHAIN_COUNT, SOLANA_PROGRAM, SOLANA_SWAP_URL } from './chains'
import { FAQS, FEES, STEPS } from './solanaSwap.const'

const settlement = '0x9008D19f58AAbD9eD0D60971565AA8510560ab41'
// The final path segment is the SDK's native BTC asset ID. The visitor supplies the recipient.
const bitcoinPreview = 'https://swap.ophis.fi/#/42161/swap/0xaf88d065e77c8cc2239327c5edb3a432268e5831/1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa?targetChainId=1000000000&sellAmount=50'

const usdc = { name: 'USDC', logo: '/logos/swap-story/usdc.svg' }

const standardColumns = ['Charge', 'Rate', 'When it applies']
const standardFees = (baseRule: string) => [
  { pair: 'Ophis base fee', detail: 'Standard batch order', base: '0.01%', rule: baseRule },
  { pair: 'Upstream volume fee', detail: 'CoW Protocol', base: '0.02%', rule: 'Applies to volatile pairs. Correlated pairs such as eligible stablecoin pairs have no upstream volume fee.' },
  { pair: 'Price improvement', detail: 'Ophis share of the gain', base: '50% or 80%', rule: 'On stablecoin pairs, 50% of the improvement, capped at 0.20% of trade value. On volatile pairs, 80%, capped at 0.99%.' },
]

const ethereum = {
  slug: 'ethereum' as const, name: 'Ethereum',
  sell: { name: 'WETH', logo: '/logos/swap-story/ethereum.svg' }, buy: usdc,
  title: 'Ethereum swaps for treasuries and wallets | Ophis',
  description: 'Swap ERC-20 tokens on Ethereum. Review the minimum received, fees and order expiry, verify settlement and add swaps to a wallet with the Ophis SDK or widget.',
  crumb: 'Swap on Ethereum', eyebrow: 'Ethereum treasury swaps',
  headline: 'Swap on Ethereum.', emphasis: 'Set your limits.',
  intro: 'Convert WETH to USDC for your treasury. Review the minimum USDC your desk will accept, the receiving wallet and the order expiry before signing.',
  app: { href: 'https://swap.ophis.fi/#/1/swap', label: 'Swap on Ethereum' },
  facts: [
    { title: 'Signed minimum', text: 'Your order sets the minimum USDC you accept for the WETH you sell.' },
    { title: 'Expiry', text: 'Choose how long the order stays valid. An unfilled order can expire without a trade.' },
    { title: 'Batch settlement', text: 'Solvers compete to fill standard ERC-20 orders in a CoW Protocol batch auction.' },
    { title: 'Trade record', text: 'Match the order to its settlement transaction and check the USDC received by the treasury wallet.' },
  ],
  how: 'How to swap WETH for USDC on Ethereum',
  summary: 'Follow a WETH sale from quote to USDC in the treasury wallet.',
  tool: 'An Ethereum wallet holding WETH',
  steps: [
    { name: 'Identify the assets', text: 'Choose Ethereum and check both token contracts against the issuers’ published addresses. Enter the amount of WETH to sell.' },
    { name: 'Compare the net USDC', text: 'Review the quote after fees. Check the minimum received against your desk’s limit and the expiry against your trading window.' },
    { name: 'Check the allowance', text: 'If the wallet requests approval, verify the token, spender and amount. An approval authorizes spending separately from this order.' },
    { name: 'Sign the order', text: 'Confirm the receiving address, amounts and expiry in the wallet. The signed order enters the auction.' },
    { name: 'Reconcile the fill', text: 'Check the order status. For a fill, match the transaction hash and token transfers to your records. Check any remaining amount before placing another order.' },
  ],
  feeIntro: 'For a standard WETH to USDC batch order, volume fees total 0.03%. A separate charge can apply if the trade beats the reference quote.',
  columns: standardColumns,
  fees: standardFees('On a sale of 10 WETH, the base fee is 0.001 WETH.'),
  note: 'Upstream price improvement rules apply separately. Compare the net quote and allow for any approval gas. Eligible Smart Save orders waive the upstream volume fee.',
  proof: {
    title: 'Verify settlement', emphasis: 'on Ethereum.',
    intro: 'For a standard batch order, check the contract that settles the trade and the transfers to your receiving wallet.',
    label: 'CoW Protocol · Ethereum mainnet',
    value: settlement,
    text: 'This is the GPv2Settlement contract. The wallet can show a different spender for token approval. Verify the spender separately before granting an allowance.',
    href: `https://etherscan.io/address/${settlement}`, link: 'View on Etherscan',
    docs: 'https://docs.cow.fi/reference/networks-and-deployments', docsLabel: 'Contract addresses',
  },
  wallets: {
    label: 'Wallet integration', title: 'Turn wallet balances', emphasis: 'into swap quotes.',
    text: 'Let customers swap a token they added manually. Use its Ethereum contract address to request a quote. Show the minimum received, keep approval and signing separate, then display the order status.',
    href: 'https://docs.ophis.fi/partners/', link: 'Explore the EVM integration',
    docs: 'https://docs.ophis.fi/widget/', docsLabel: 'Embed the widget',
  },
  guides: ['gasless-swaps-how-intents-work'],
  faqs: [
    { q: 'What should a treasury desk keep for its records?', a: 'Keep the order ID, signed terms, receiving address and settlement transaction hash. Reconcile the actual token transfers against the order. An order submission alone does not establish a fill.' },
    { q: 'Do these expiry rules also apply to OTC orders?', a: 'The separate Ethereum OTC desk uses public escrow orders for WETH, USDC and DAI. An OTC order stays open until filled or cancelled. Check the transaction result and order status after cancelling.' },
    { q: 'Can a wallet offer swaps for manually added tokens?', a: 'Yes, when the token is supported and the selected amount has an executable quote. Use the Ethereum contract address to identify the asset. If you cannot verify the contract or get a quote, stop before approving a spend.' },
    { q: 'Why does my wallet ask for an approval and a signature?', a: 'An approval lets a spender move a token up to an allowance. An order signature authorizes a particular trade with a minimum output and an expiry. Check both requests separately.' },
    { q: 'Do I need ETH to swap ERC-20 tokens?', a: 'For a standard order with enough allowance, a solver pays settlement gas and the quote reflects execution costs. A separate approval or a transaction involving native ETH can require ETH in your wallet.' },
    { q: 'What if the order expires?', a: 'Check the order status and any transfers first. Only the unfilled amount expires. Request a fresh quote if you still want to trade the remaining balance.' },
  ],
}

const inkApp = 'https://swap.ophis.fi/#/57073/swap'
const inkUsdt0 = '0x0200C29006150606B650577BBE7B6248F58470c1'
const inkUsdc = '0x2D270e6886d130D724215A266106e6832161EAEd'

const ink = {
  slug: 'ink' as const, name: 'Ink',
  sell: { name: 'USDT0', logo: '/logos/swap-story/usdt0.png' }, buy: usdc,
  title: 'Ink Swap | DEX Aggregator for Ink | Ophis',
  description: 'Swap tokens on Ink with Ophis. Get a USDT0 to native USDC quote, check fees and your minimum received, then sign the order in your wallet.',
  crumb: 'Swap on Ink', eyebrow: 'Ink DEX aggregator',
  headline: 'Swap tokens on Ink.', emphasis: 'On your terms.',
  intro: 'Trade USDT0, USDC and other tokens from your wallet. Check the fees and the minimum you’ll receive before you sign. Solvers compete to fill your order on Ink.',
  app: { href: inkApp, label: 'Swap on Ink' },
  example: { href: `${inkApp}/${inkUsdt0}/${inkUsdc}?sellAmount=100`, label: 'Preview 100 USDT0 in USDC' },
  facts: [
    { title: 'One network', text: 'Both tokens stay on Ink, chain ID 57073. You can trade a balance you already hold on Ink without bridging.' },
    { title: 'Signed minimum', text: 'You set the least USDC you’ll accept. The settlement contract enforces that limit.' },
    { title: 'Solver competition', text: 'The solvers pictured have settled orders on Ink. The participants and routes vary by auction.' },
    { title: 'Wallet approval', text: 'Check the spender and amount if your wallet asks for a token approval before you sign the order.' },
  ],
  how: 'How to swap USDT0 for USDC on Ink',
  summary: 'Follow a swap from USDT0 to native USDC. Open the example and change the amount to suit your balance.',
  tool: 'An EVM wallet with USDT0 on Ink',
  steps: [
    { name: 'Select Ink', text: 'Connect your wallet on Ink. If your tokens are on another network, check the bridge route and its costs separately.' },
    { name: 'Choose USDT0 and native USDC', text: 'Enter the amount to sell. Check the token addresses, especially if your wallet also lists bridged USDC.e.' },
    { name: 'Review the quote', text: 'Compare the expected USDC after fees with the minimum you’ll accept. Check the receiving address and expiry.' },
    { name: 'Approve and sign', text: 'If an allowance is needed, verify the spender and amount first. Then review and sign the swap order in your wallet.' },
    { name: 'Check the result', text: 'Open the order status and check the USDC transfer on the Ink explorer. If the order expires, check for any fills before trading the remaining balance.' },
  ],
  feeIntro: 'On a standard order for 100 USDT0, the Ophis base fee is 0.01 USDT0. The final amount you receive also depends on the route and any price improvement.',
  columns: standardColumns,
  fees: standardFees('Applies to standard swaps on Ink, including eligible Smart Save orders.'),
  note: 'Upstream price improvement rules apply separately. Smart Save waives the upstream volume fee when it applies. A pair with no upstream volume fee has no extra volume saving.',
  proof: {
    title: 'Verify settlement', emphasis: 'on Ink.',
    intro: 'Open the filled order’s transaction on the Ink explorer. Check the token contracts, amounts and receiving address.',
    label: 'CoW Protocol · Ink mainnet',
    value: settlement,
    text: 'This contract settles orders on Ink. The spender for a token approval can be different. Check the requested allowance separately.',
    href: `https://explorer.inkonchain.com/address/${settlement}`, link: 'View on Ink explorer',
    docs: 'https://docs.ophis.fi/fees/', docsLabel: 'Read the fee policy',
  },
  wallets: {
    label: 'Token contracts', title: 'Which USDC', emphasis: 'on Ink?',
    text: 'Circle issues native USDC on Ink. Bridged USDC.e has a separate contract and balance. The example uses native USDC. Check both token addresses before you trade.',
    href: `https://explorer.inkonchain.com/token/${inkUsdc}`, link: 'Native USDC on Ink',
    docs: `https://explorer.inkonchain.com/token/${inkUsdt0}`, docsLabel: 'USDT0 on Ink',
  },
  guides: ['gasless-swaps-how-intents-work'],
  faqs: [
    { q: 'How does the Ophis DEX aggregator work on Ink?', a: 'Ophis lets you swap tokens on Ink from your own wallet. You sign an order with a minimum amount and an expiry. Solvers compete to fill it through CoW Protocol. An order can expire without a fill.' },
    { q: 'Which tokens can I swap on Ink?', a: 'Examples include USDT0, native USDC and WETH. Select both tokens and enter your amount to check the current route. A token listing alone does not guarantee a quote.' },
    { q: 'Do I need ETH for gas on Ink?', a: 'Signing a standard ERC-20 order is gasless. The solver pays settlement gas and the quote reflects execution costs. A token approval or a native ETH deposit can require ETH on Ink.' },
    { q: 'What fees apply to an Ink swap?', a: 'Ophis charges a 0.01% base fee on standard orders. Price improvement and upstream fees can also apply. Smart Save can waive an applicable upstream volume fee. The Ophis base fee still applies.' },
    { q: 'How can I check an Ink swap before signing?', a: 'Verify Ink as the network, both token contracts, the spender and allowance, your minimum received, the recipient and the expiry. Reject the request if any detail differs from your intended trade.' },
    { q: 'Do I need to bridge to swap on Ink?', a: 'No. If you hold the sell token on Ink and want to receive another token on Ink, use a same-chain swap. Moving assets between networks requires a separate cross-chain route.' },
  ],
}

const bitcoin = {
  slug: 'bitcoin' as const, name: 'Bitcoin',
  sell: usdc, buy: { name: 'BTC', logo: '/logos/bitcoin.svg' },
  title: 'Swap USDC to native Bitcoin | Ophis',
  description: 'Preview USDC on Arbitrum to BTC in a Bitcoin wallet. Compare the net amount, fees and deadline, verify the recipient and review recovery steps before funding.',
  crumb: 'Swap USDC to Bitcoin', eyebrow: 'Bitcoin treasury transfers',
  headline: 'From USDC', emphasis: 'to native Bitcoin.',
  intro: 'Fund a Bitcoin treasury wallet with USDC on Arbitrum. Check how much BTC will arrive, what the route costs and when your team needs to pay.',
  app: { href: bitcoinPreview, label: 'Preview 50 USDC in BTC' },
  facts: [
    { title: 'Native BTC', text: 'Select Bitcoin on-chain to receive BTC at a Bitcoin mainnet address. Wrapped tokens use a different network.' },
    { title: 'Net amount', text: 'Compare the BTC your wallet would receive for the same USDC amount, including the costs shown in each quote.' },
    { title: 'Payment deadline', text: 'Each quote has a funding window. Check that your team can authorize the payment before it expires.' },
    { title: 'Recovery', text: 'Keep the transfer record. If the route uses swap keys, save the encrypted backup before funding.' },
  ],
  how: 'How to swap USDC on Arbitrum for Bitcoin',
  summary: 'Follow a USDC payment on Arbitrum through to delivery in a Bitcoin wallet.',
  tool: 'An Arbitrum wallet and a Bitcoin receiving address',
  steps: [
    { name: 'Set the USDC amount', text: 'Open the editable 50 USDC example. Confirm Arbitrum as the source and Bitcoin on-chain as the destination. Availability depends on the amount and the live quote.' },
    { name: 'Verify the destination', text: 'Enter the Bitcoin mainnet address from the receiving wallet. Check the entire address and confirm the source-chain refund address when the route requests one.' },
    { name: 'Review the payment terms', text: 'Check the provider, net BTC, minimum if shown, fees and funding deadline. Allow time for any internal approvals.' },
    { name: 'Save the recovery details', text: 'If the app asks you to encrypt swap keys, download the backup for this order before paying. Store the password separately. Ophis cannot reset it.' },
    { name: 'Fund once and reconcile', text: 'Follow this order’s payment instructions, including any required memo. Keep the transfer record and match the BTC received to the destination transaction.' },
  ],
  feeIntro: 'Compare routes at the same USDC amount. Start with the BTC delivered and check which costs the quote already includes.',
  columns: ['Cost', 'Unit', 'What to check'],
  fees: [
    { pair: 'Protocol fee', detail: 'Quoted by the route', base: 'sats', rule: 'When shown in satoshis, compare the charge with the net BTC amount. One BTC equals 100 million sats.' },
    { pair: 'Bitcoin network fee', detail: 'On-chain delivery', base: 'sats', rule: 'Read the network charge on the current quote. Avoid subtracting fees a second time from a net amount.' },
    { pair: 'Source network gas', detail: 'Arbitrum wallet', base: 'ETH', rule: 'Check the wallet estimate for any approval or source transfer. The cost can be separate from the BTC quote.' },
  ],
  note: 'Claim or refund transactions can cost extra. Other providers can display fees in different assets. A quote’s payment deadline tells you when to fund the order. Delivery time depends on the route and network confirmations.',
  proof: {
    title: 'Track the transfer.', emphasis: 'Keep the backup.',
    intro: 'If a payment is pending, check the source transaction and the saved order before taking another action.',
    label: 'Recovery for orders with swap keys',
    value: 'BTC swaps and backups',
    text: 'Open this panel in the app. Unlock the stored keys or choose Restore backup with the encrypted file and password. A restored order is for recovery only. Never pay it again.',
    href: 'https://docs.ophis.fi/networks-assets/#bitcoin-and-lightning', link: 'Payment and recovery guide',
    docs: 'https://docs.ophis.fi/networks-assets/#externally-funded-swaps-through-near-intents', docsLabel: 'Deposit routes',
  },
  wallets: {
    label: 'Link from your app', title: 'Offer a Bitcoin route', emphasis: 'from your app.',
    text: 'For a customer holding USDC on Arbitrum, link to the standalone swap app. Let the customer choose the amount, check the live route and enter the Bitcoin address there. Use the EVM SDK for EVM orders only.',
    href: bitcoinPreview, link: 'Open the editable example',
    docs: 'https://docs.ophis.fi/networks-assets/', docsLabel: 'Check network support',
  },
  guides: ['crosschain-swap'],
  faqs: [
    { q: 'What should the treasury keep for reconciliation?', a: 'Keep the quoted terms, source transaction, order reference and destination transaction. Check the BTC received in the destination wallet. Store any recovery keys separately from shared records.' },
    { q: 'Can a wallet submit this Bitcoin route with the EVM SDK?', a: 'The EVM SDK builds orders for supported EVM networks. Use the standalone app for eligible Bitcoin routes. The app shows the instructions for the selected provider.' },
    { q: 'Can I swap BTC for stablecoins?', a: 'Check the reverse direction in the app. Availability depends on the network, asset, amount and live quote. For a BTC deposit, follow the amount, address, refund details and deadline for that order only.' },
    { q: 'How do I receive BTC over Lightning?', a: 'Choose Bitcoin Lightning when available. Create an unexpired Bitcoin mainnet invoice for the required fixed amount in whole sats. An on-chain Bitcoin address is for a different payment network.' },
    { q: 'Is WBTC the same as receiving bitcoin?', a: 'WBTC is a token on another blockchain. To receive native BTC in a Bitcoin wallet, select the Bitcoin network and check that the quoted output is BTC.' },
    { q: 'What if the transfer uses a NEAR Intents deposit?', a: 'Save that transfer’s tracking record and follow its deposit and refund instructions. The recovery steps for orders with encrypted swap keys apply only to those orders.' },
  ],
}

const solana = {
  slug: 'solana' as const, name: 'Solana',
  sell: { name: 'SOL', logo: '/logos/solana.svg' }, buy: usdc,
  title: 'Swap on Solana: SOL and SPL tokens with your wallet | Ophis',
  description: 'Swap SOL and SPL tokens on Solana in the Ophis app. Compare executable quotes, review fees and confirm a market swap with your own wallet.',
  crumb: 'Swap on Solana', eyebrow: 'Native Solana swaps',
  headline: 'Swap on Solana.', emphasis: 'On your terms.',
  intro: 'Swap SOL and SPL tokens from your wallet. Review the minimum you’ll receive before you confirm. With atomic execution, both transfers settle in one transaction.',
  app: { href: SOLANA_SWAP_URL, label: 'Swap on Solana' },
  how: 'How to swap on Solana with Ophis',
  summary: 'Five steps to review and confirm a Solana swap.',
  tool: 'A Solana wallet such as Phantom, Solflare or Backpack',
  steps: STEPS,
  feeIntro: 'Atomic market swaps use a base fee, plus a share of price improvement only when the swap beats its quote.',
  columns: ['Pair', 'Base fee', 'When the swap beats its quote'],
  fees: FEES.map(fee => ({ ...fee, rule: `Ophis keeps 50% of the improvement, capped at ${fee.cap} of the trade` })),
  proof: {
    title: 'The Ophis program', emphasis: 'on Solana.',
    intro: 'The swap records the amount you sell and the minimum you accept. The program rejects any settlement below that minimum.',
    label: 'Ophis settlement program, Solana mainnet',
    value: SOLANA_PROGRAM,
    text: 'Native Solana swaps settle through this program. With atomic execution, both transfers settle in one transaction. If an atomic swap transaction is included but fails, the transfers revert but the network fee still applies. A Solana swap does not use an EVM orderbook or EIP-712 signing.',
    href: `https://explorer.solana.com/address/${SOLANA_PROGRAM}`, link: 'View the program on Solana Explorer',
    docs: 'https://docs.ophis.fi/networks-assets/#native-solana-swaps', docsLabel: 'Solana swaps in the docs',
  },
  guides: ['solana-dex-aggregator', 'solana-bridge'],
  faqs: FAQS,
}

export const swapPages = [ethereum, ink, bitcoin, solana].map(page => ({
  ...page,
  logo: page.slug === 'bitcoin' ? page.buy.logo : page.slug === 'ink' ? '/logos/chain-ink.svg' : page.sell.logo,
}))
export type SwapPage = (typeof swapPages)[number]

export const networkDirectory = {
  slug: 'chains' as const, crumb: 'Supported chains', logo: '/logos/swap-story/ophis.svg',
  eyebrow: 'Network coverage', headline: 'Supported', emphasis: 'chains',
  intro: `Check chain IDs and settlement for your treasury across ${EVM_CHAIN_COUNT} EVM chains. See what your wallet needs for Solana swaps and Bitcoin payments.`,
  wallets: { label: 'Wallet integration' },
  facts: [
    { href: '#chains', title: `${EVM_CHAIN_COUNT} EVM chains`, text: 'Look up each chain ID and who runs its batch auctions.' },
    { href: '#solana', title: 'Solana', text: 'Swap SOL and SPL tokens directly with a Solana wallet.' },
    { href: '#bitcoin', title: 'Bitcoin & Lightning', text: 'Check which address or invoice you need to receive BTC.' },
    { href: '#cross-chain', title: 'Cross-chain routes', text: 'Find deposit networks and check the requirements for each route.' },
  ],
}
