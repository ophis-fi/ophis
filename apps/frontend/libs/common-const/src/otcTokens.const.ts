import { SupportedChainId } from '@cowprotocol/cow-sdk'

import { EURC_MAINNET } from './mainnetTokens.const'
import { WETH_MAINNET } from './nativeAndWrappedTokens'
import { DAI, USDC_MAINNET, USDT, WBTC } from './tokens'
import { TokenWithLogo } from './types'

const mainnet = SupportedChainId.MAINNET
const kBtcAddress = '0x73E0C0d45E048D25Fc26Fa3159b0aA04BfA4Db98'
const xaut = new TokenWithLogo(
  '/logos/token-xaut.png',
  mainnet,
  '0x68749665FF8D2d112Fa859AA293F07A622782F38',
  6,
  'XAUt',
  'Tether Gold',
)
const paxg = new TokenWithLogo(
  '/logos/token-paxg.png',
  mainnet,
  '0x45804880De22913dAFE09f4980848ECE6EcbAf78',
  18,
  'PAXG',
  'PAX Gold',
)
const cbbtc = new TokenWithLogo(
  '/logos/token-cbbtc.png',
  mainnet,
  '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf',
  8,
  'cbBTC',
  'Coinbase Wrapped BTC',
)
const kbtc = new TokenWithLogo('/logos/token-kbtc.png', mainnet, kBtcAddress, 8, 'kBTC', 'Kraken Wrapped Bitcoin')

const zchf = new TokenWithLogo(
  '/logos/token-zchf.png',
  mainnet,
  '0xB58E61C3098d85632Df34EecfB899A1Ed80921cB',
  18,
  'ZCHF',
  'Frankencoin',
)

const issuerControls = ['upgradeable', 'blacklistable', 'pausable'] as const

export const OTC_MAINNET_ASSETS = [
  { token: WETH_MAINNET, escrowRisks: [] },
  { token: USDC_MAINNET, escrowRisks: issuerControls },
  { token: DAI, escrowRisks: [] },
  { token: USDT, escrowRisks: [...issuerControls, 'configurable transfer fee'] },
  { token: xaut, escrowRisks: ['upgradeable', 'blacklistable'] },
  { token: paxg, escrowRisks: issuerControls },
  { token: cbbtc, escrowRisks: issuerControls },
  { token: kbtc, escrowRisks: issuerControls },
  { token: WBTC, escrowRisks: ['pausable'] },
  { token: EURC_MAINNET, escrowRisks: issuerControls },
  { token: zchf, escrowRisks: ['privileged protocol spenders'] },
] as const
