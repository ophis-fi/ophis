import { OPHIS_ETHEREUM_OTC_MANIFEST } from './otc.const'

import type { OtcManifest } from './otc.types'

/** Deployment transaction 0xf566954c3304171fe2c071272829b62ae85f5ed6651b36ad972745831055f28a. */
export const OPHIS_FEE_ESCROW: OtcManifest = {
  ...OPHIS_ETHEREUM_OTC_MANIFEST,
  version: 'ophis-fees-v2',
  contract: {
    address: '0x153Ed5cf6911ed4180d37Aa6f93A8AC137fB3A33',
    runtimeCodeHash: '0x496a11d3b09baef0d1213b4980c23e5a1ebe1244051cf266513781057caf8f29',
  },
  deploymentBlock: 26_545_400n,
  enabledTransactionSelectors: ['0xfc05ca31', '0x121f30ef', '0x514fcac7'],
}
