import { type Hex, type Chain } from 'viem'
import { mainnet, optimism, bsc, polygon, plasma, arbitrum, avalanche, ink } from 'viem/chains'

export const TENET_ASSETS = ['USDT0', 'XAUT0', 'USAT'] as const
export type TenetAsset = (typeof TENET_ASSETS)[number]
export interface Deployment {
  token: Hex
  oft: Hex
}
export type Network = { chain: Chain; chainId: number; eid: number } & Partial<Record<TenetAsset, Deployment>>

// https://docs.tenet.network/api/deployments
// Avalanche USAT uses the Ethereum adapter's peer for EID 30106 and its token().
// https://tenet.network/bridges/usat-ethereum-to-avalanche
export const TENET_NETWORKS = [
  {
    chain: arbitrum,
    chainId: arbitrum.id,
    eid: 30110,
    USDT0: { token: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9', oft: '0x14E4A1B13bf7F943c8ff7C51fb60FA964A298D92' },
    XAUT0: { token: '0x40461291347e1eCbb09499F3371D3f17f10d7159', oft: '0xf40542a7B66AD7C68C459EE3679635D2fDB6dF39' },
  },
  {
    chain: polygon,
    chainId: polygon.id,
    eid: 30109,
    USDT0: { token: '0xc2132D05D31c914a87C6611C10748AEb04B58e8F', oft: '0x6BA10300f0DC58B7a1e4c0e41f5daBb7D7829e13' },
    XAUT0: { token: '0xF1815bd50389c46847f0Bda824eC8da914045D14', oft: '0x5421Cf4288d8007D3c43AC4246eaFCe5b049e352' },
  },
  {
    chain: mainnet,
    chainId: mainnet.id,
    eid: 30101,
    USDT0: { token: '0xdAC17F958D2ee523a2206206994597C13D831ec7', oft: '0x6C96dE32CEa08842dcc4058c14d3aaAD7Fa41dee' },
    XAUT0: { token: '0x68749665FF8D2d112Fa859AA293F07A622782F38', oft: '0xb9c2321BB7D0Db468f570D10A424d1Cc8EFd696C' },
    USAT: { token: '0x07041776f5007ACa2A54844F50503a18A72A8b68', oft: '0x18171f318A49051301C3422b6042fcA2d8Be43DF' },
  },
  {
    chain: optimism,
    chainId: optimism.id,
    eid: 30111,
    USDT0: { token: '0x01bFF41798a0BcF287b996046Ca68b395DbC1071', oft: '0xF03b4d9AC1D5d1E7c4cEf54C2A313b9fe051A0aD' },
  },
  {
    chain: bsc,
    chainId: bsc.id,
    eid: 30102,
    XAUT0: { token: '0x21cAef8A43163Eea865baeE23b9C2E327696A3bf', oft: '0x53c3a64c8942288e12813c1f8457db45980bcfc2' },
  },
  {
    chain: avalanche,
    chainId: avalanche.id,
    eid: 30106,
    XAUT0: { token: '0x2775d5105276781B4b85bA6eA6a6653bEeD1dd32', oft: '0x7E7866bc840aFf9f517a49AfDbfC9e7C7Aba9a68' },
    USAT: { token: '0x9A5926fd88F747c357738b1e82aFB46AB80f0A6b', oft: '0xdcee5ef6779567c27e69d57f6a143449372d1784' },
  },
  {
    chain: ink,
    chainId: ink.id,
    eid: 30339,
    USDT0: { token: '0x0200C29006150606B650577BBE7B6248F58470c1', oft: '0x1cB6De532588fCA4a21B7209DE7C456AF8434A65' },
    XAUT0: { token: '0xF50258D3c1dd88946C567920B986A12e65b50dAc', oft: '0xA1bE1572B4beef24f812EfDc58bdc41D56a0dAB2' },
  },
  {
    chain: plasma,
    chainId: plasma.id,
    eid: 30383,
    USDT0: { token: '0xB8CE59FC3717ada4C02eaDF9682A9e934F625ebb', oft: '0x02ca37966753bDdDf11216B73B16C1dE756A7CF9' },
    XAUT0: { token: '0x1B64B9025EEbb9A6239575dF9Ea4b9Ac46D4d193', oft: '0x63aB93cBC9d4ecD9c4947b1A38F458147C08E6F7' },
  },
] as const satisfies readonly Network[]

export function tenetNetwork(id: number): Network {
  const network = TENET_NETWORKS.find((n) => n.chainId === id)
  if (!network) throw new Error('Unsupported TENET network')
  return network
}

export function deployment(network: Network, asset: TenetAsset): Deployment {
  const result = network[asset]
  if (!result) throw new Error('Unsupported TENET asset')
  return result
}
