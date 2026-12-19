import { OPHIS_PARTNER_FEE_RECIPIENT } from 'ophis/partnerFeeDefault'

import { toKeccak256 } from 'common/utils/toKeccak256'

import { buildAppData, BuildAppDataParams, replaceHooksOnAppData } from './buildAppData'

jest.mock('cowSdk', () => ({
  metadataApiSDK: new (jest.requireActual('@cowprotocol/cow-sdk').MetadataApi)(),
}))

const standard: BuildAppDataParams = {
  orderClass: 'market',
  appCode: 'test',
  slippageBips: 50,
  utm: undefined,
  partnerFee: { volumeBps: 1, recipient: '0x1111111111111111111111111111111111111111' },
}

it('hashes the opt-in with slippage and partner fees and retains it through hook replacement', async () => {
  const ordinary = await buildAppData(standard)
  const waiting = await buildAppData({ ...standard, waitMode: 'ophis' })
  const updated = await replaceHooksOnAppData(waiting, undefined)
  expect(ordinary.doc.metadata).not.toHaveProperty('ophisWaitAndSave')
  expect(ordinary.appDataKeccak256).not.toBe(waiting.appDataKeccak256)
  for (const info of [waiting, updated]) {
    const { metadata } = JSON.parse(info.fullAppData)
    expect(metadata).toMatchObject({
      ophisWaitAndSave: true,
      quote: { slippageBips: 50 },
      partnerFee: standard.partnerFee,
    })
    expect(metadata).not.toHaveProperty('validFrom')
    expect(info.appDataKeccak256).toBe(toKeccak256(info.fullAppData))
  }
})

it('never enables a limit order', async () => {
  const limit = await buildAppData({ ...standard, orderClass: 'limit', waitMode: 'ophis' })
  expect(limit.doc.metadata).not.toHaveProperty('ophisWaitAndSave')
  const hosted = await buildAppData({ ...standard, orderClass: 'limit', waitMode: 'cow' })
  expect(hosted.doc.metadata).not.toHaveProperty('enableWaitForCow')
})

it('keeps Ophis fees and only the hosted wait flag through hook replacement', async () => {
  const partnerFee = { volumeBps: 1, recipient: OPHIS_PARTNER_FEE_RECIPIENT }
  const hosted = await buildAppData({ ...standard, partnerFee, waitMode: 'cow' })
  for (const info of [hosted, await replaceHooksOnAppData(hosted, undefined)]) {
    const { metadata } = JSON.parse(info.fullAppData)
    expect(metadata).toMatchObject({ enableWaitForCow: true, partnerFee })
    expect(metadata).not.toHaveProperty('ophisWaitAndSave')
    expect(info.appDataKeccak256).toBe(toKeccak256(info.fullAppData))
  }
})

it('waives exactly the single Ophis base fee on waiting swaps', async () => {
  const partnerFee = { volumeBps: 1, recipient: OPHIS_PARTNER_FEE_RECIPIENT }
  const ordinary = await buildAppData({ ...standard, partnerFee })
  const waiting = await buildAppData({ ...standard, partnerFee, waitMode: 'ophis' })
  expect(JSON.parse(ordinary.fullAppData).metadata.partnerFee).toEqual(partnerFee)
  expect(JSON.parse(waiting.fullAppData).metadata).not.toHaveProperty('partnerFee')
  expect(JSON.parse(waiting.fullAppData).metadata.ophisWaitAndSave).toBe(true)
})
