import { parseAbi } from 'viem'
import { arbitrum, polygon } from 'viem/chains'

// https://docs.tenet.network/technical-documentation/deployments
export const TENET_NETWORKS = [
  {
    chainId: arbitrum.id,
    eid: 30110,
    USDT0: {
      token: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9',
      oft: '0x14E4A1B13bf7F943c8ff7C51fb60FA964A298D92',
    },
    XAUT0: {
      token: '0x40461291347e1eCbb09499F3371D3f17f10d7159',
      oft: '0xf40542a7B66AD7C68C459EE3679635D2fDB6dF39',
    },
  },
  {
    chainId: polygon.id,
    eid: 30109,
    USDT0: {
      token: '0xc2132D05D31c914a87C6611C10748AEb04B58e8F',
      oft: '0x6BA10300f0DC58B7a1e4c0e41f5daBb7D7829e13',
    },
    XAUT0: {
      token: '0xF1815bd50389c46847f0Bda824eC8da914045D14',
      oft: '0x5421Cf4288d8007D3c43AC4246eaFCe5b049e352',
    },
  },
] as const

export const TENET_ABI = parseAbi([
  'function token() view returns (address)',
  'function sharedDecimals() view returns (uint8)',
  'function approvalRequired() view returns (bool)',
  'function peers(uint32) view returns (bytes32)',
  'struct SendParam { uint32 dstEid; bytes32 to; uint256 amountLD; uint256 minAmountLD; bytes extraOptions; bytes composeMsg; bytes oftCmd; }',
  'function quoteOFT(SendParam) view returns ((uint256,uint256),(int256,string)[],(uint256,uint256))',
  'function quoteSend(SendParam,bool) view returns ((uint256,uint256))',
])
