import { parseAbi } from 'viem'

export const TENET_ABI = parseAbi([
  'function token() view returns (address)',
  'function sharedDecimals() view returns (uint8)',
  'function approvalRequired() view returns (bool)',
  'function peers(uint32) view returns (bytes32)',
  'struct SendParam { uint32 dstEid; bytes32 to; uint256 amountLD; uint256 minAmountLD; bytes extraOptions; bytes composeMsg; bytes oftCmd; }',
  'function quoteOFT(SendParam) view returns ((uint256,uint256),(int256,string)[],(uint256,uint256))',
  'function quoteSend(SendParam,bool) view returns ((uint256,uint256))',
  'function send(SendParam,(uint256 nativeFee,uint256 lzTokenFee),address) payable returns ((bytes32,uint64,(uint256,uint256)),(uint256,uint256))',
  'event OFTSent(bytes32 indexed guid,uint32 dstEid,address indexed fromAddress,uint256 amountSentLD,uint256 amountReceivedLD)',
  'event OFTReceived(bytes32 indexed guid,uint32 srcEid,address indexed toAddress,uint256 amountReceivedLD)',
])
