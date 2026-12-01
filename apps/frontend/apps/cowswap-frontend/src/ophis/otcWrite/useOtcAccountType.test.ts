import { AccountType } from '@cowprotocol/types'

import { classifyOtcAccount } from './useOtcAccountType'

it('classifies code returned by a successful Ethereum read', () => {
  expect(classifyOtcAccount(undefined)).toBe(AccountType.EOA)
  expect(classifyOtcAccount('0x')).toBe(AccountType.EOA)
  expect(classifyOtcAccount('0xef01000000000000000000000000000000000000000001')).toBe(AccountType.EIP7702EOA)
  expect(classifyOtcAccount('0x6001')).toBe(AccountType.SMART_CONTRACT)
})
