import { UtmParams } from '@cowprotocol/common-utils'
import { stringifyDeterministic } from '@cowprotocol/cow-sdk'

import { metadataApiSDK } from 'cowSdk'

import { isOphisBaseFee, WaitMode } from 'common/utils/isWaitAndSave.utils'
import { toKeccak256 } from 'common/utils/toKeccak256'

import { filterHooks, HooksFilter } from './appDataFilter'
import { ophisReferrerForRefCode } from './ophisReferrer'
import { removePermitHookFromHooks, typedAppDataHooksToAppDataHooks } from './typedHooks'

import { UserConsentsMetadata } from '../hooks/useRwaConsentForAppData'
import {
  AppDataHooks,
  AppDataInfo,
  AppDataOrderClass,
  AppDataPartnerFee,
  AppDataRootSchema,
  AppDataWidget,
  TypedAppDataHooks,
} from '../types'

import type { OphisBasketTag } from 'ophis/basketMetadata'

export type BuildAppDataParams = {
  appCode: string
  environment?: string
  slippageBips: number
  isSmartSlippage?: boolean
  orderClass: AppDataOrderClass
  waitMode?: WaitMode
  refCode?: string
  utm: UtmParams | undefined
  typedHooks?: TypedAppDataHooks
  widget?: AppDataWidget
  partnerFee?: AppDataPartnerFee
  replacedOrderUid?: string
  userConsent?: UserConsentsMetadata
  /**
   * Ophis basket (multi-order) marker. Present on each leg of an "ophis-multi-order"
   * basket; spread into metadata.ophisBasket so the leg's appData carries { id, leg,
   * legs }. Absent for ordinary single orders. The rebate indexer reads it as a
   * passthrough (basket_id); the orders table groups legs by it. It is NOT a
   * settlement primitive (Phase A legs are independent, non-atomic CoW orders).
   */
  ophisBasket?: OphisBasketTag
}

async function generateAppDataFromDoc(
  doc: AppDataRootSchema,
): Promise<Pick<AppDataInfo, 'fullAppData' | 'appDataKeccak256'>> {
  const fullAppData = await stringifyDeterministic(doc)
  const appDataKeccak256 = toKeccak256(fullAppData)
  return { fullAppData, appDataKeccak256 }
}

export async function buildAppData({
  slippageBips,
  isSmartSlippage,
  refCode,
  appCode,
  environment,
  orderClass: orderClassName,
  waitMode,
  utm,
  typedHooks,
  widget,
  partnerFee,
  replacedOrderUid,
  userConsent,
  ophisBasket,
}: BuildAppDataParams): Promise<AppDataInfo> {
  const referrerParams: AppDataRootSchema['metadata']['referrer'] = refCode ? { code: refCode } : undefined
  // On-chain partner attribution: for registered ON_CHAIN_PARTNER_REF_CODES only, embed the
  // ref code at metadata.ophisReferrer.code (the field the rebate indexer credits from chain).
  // undefined for affiliate/unknown codes → no on-chain tag (they keep the /ref/bind arm).
  const ophisReferrer = ophisReferrerForRefCode(refCode)

  const quoteParams = {
    slippageBips,
    ...(isSmartSlippage !== undefined ? { smartSlippage: isSmartSlippage } : undefined),
  }
  const orderClass = { orderClass: orderClassName }
  const wait = orderClassName === 'market' && waitMode
  const replacedOrder = replacedOrderUid ? { uid: replacedOrderUid } : undefined

  const doc = await metadataApiSDK.generateAppDataDoc({
    appCode,
    environment,
    metadata: {
      referrer: referrerParams,
      quote: quoteParams,
      orderClass,
      ...waitMetadata(wait),
      utm,
      hooks: typedAppDataHooksToAppDataHooks(typedHooks),
      widget,
      partnerFee: wait === 'ophis' ? waitingFee(partnerFee) : partnerFee,
      ...{ replacedOrder },
      ...(userConsent ? userConsent : {}),
      // Ophis basket leg marker (metadata.ophisBasket = { id, leg, legs }). Spread
      // like userConsent because it is an Ophis extension key not declared in CoW's
      // AppData schema; the orderbook accepts unknown metadata keys.
      ...(ophisBasket ? { ophisBasket } : {}),
      // Ophis extension key (partner codes only). generateAppDataDoc is a NON-validating
      // shallow merge, so this survives verbatim into the signed fullAppData; the CoW
      // orderbook accepts it (we never call validateAppDataDoc, which rejects
      // additionalProperties). The rebate indexer reads metadata.ophisReferrer.code.
      ...(ophisReferrer ? { ophisReferrer } : {}),
    },
  })

  const { fullAppData, appDataKeccak256 } = await generateAppDataFromDoc(doc)

  return { doc, fullAppData, appDataKeccak256 }
}

function waitMetadata(mode: WaitMode | false | undefined): { ophisWaitAndSave?: true; enableWaitForCow?: true } {
  if (mode === 'ophis') return { ophisWaitAndSave: true }
  return mode === 'cow' ? { enableWaitForCow: true } : {}
}

function waitingFee(fee: AppDataPartnerFee | undefined): AppDataPartnerFee | undefined {
  return isOphisBaseFee(fee) ? undefined : fee
}

export async function replaceHooksOnAppData(
  appData: AppDataInfo,
  hooks: AppDataHooks | undefined,
  preHooksFilter?: HooksFilter,
  postHooksFilter?: HooksFilter,
): Promise<AppDataInfo> {
  const { doc } = appData

  const filteredHooks = filterHooks(hooks, preHooksFilter, postHooksFilter)

  const newDoc = {
    ...doc,
    metadata: {
      ...doc.metadata,
      hooks: filteredHooks,
    },
  }

  if (!newDoc.metadata.hooks) {
    delete newDoc.metadata.hooks
  }

  const { fullAppData, appDataKeccak256 } = await generateAppDataFromDoc(newDoc)

  return {
    doc: newDoc,
    fullAppData,
    appDataKeccak256,
  }
}

export function removePermitHookFromAppData(
  appData: AppDataInfo,
  typedHooks: TypedAppDataHooks | undefined,
): Promise<AppDataInfo> {
  return replaceHooksOnAppData(appData, removePermitHookFromHooks(typedHooks))
}
