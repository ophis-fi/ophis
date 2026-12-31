import { atom } from 'jotai'

import {
  HYPEREVM_ENABLED,
  HYPEREVM_LOCAL,
  HYPEREVM_USDT0,
  HYPEREVM_CHAIN_ID,
  HYPEREVM_TOKENS,
  NATIVE_CURRENCIES,
  TokenWithLogo,
} from '@cowprotocol/common-const'
import { TokenInfo } from '@cowprotocol/types'

import { blockedListSourcesAtom } from './blockedListSourcesAtom'
import { favoriteTokensAtom } from './favoriteTokensAtom'
import { userAddedTokensAtom } from './userAddedTokensAtom'

import { getSourceAsKey } from '../../hooks/lists/useIsListBlocked'
import { TokensBySymbolState, TokensMap } from '../../types'
import { isExcludedListToken } from '../../utils/excludedListTokens'
import { lowerCaseTokensMap } from '../../utils/lowerCaseTokensMap'
import { parseTokenInfo } from '../../utils/parseTokenInfo'
import { tokenMapToListWithLogo } from '../../utils/tokenMapToListWithLogo'
import { environmentAtom } from '../environmentAtom'
import { listsEnabledStateAtom, listsStatesListAtom, tokenListsUpdatingAtom } from '../tokenLists/tokenListsStateAtom'

export interface TokensByAddress {
  [address: string]: TokenWithLogo | undefined
}

export interface TokensBySymbol {
  [address: string]: TokenWithLogo[]
}

interface TokensState {
  activeTokens: TokensMap
  inactiveTokens: TokensMap
}

const tokensStateAtom = atom(async (get) => {
  const { chainId, selectedLists } = get(environmentAtom)
  const listsStatesList = await get(listsStatesListAtom)
  const listsEnabledState = await get(listsEnabledStateAtom)
  const blockedListSources = get(blockedListSourcesAtom)

  return {
    listsCount: listsStatesList.length,
    // Always process lists in a deterministic order so that precedence
    // between lists is stable across sessions/updates. Lower priority
    // value means higher precedence in our config (e.g. CowSwap list is 1).
    tokensState: [...listsStatesList]
      .sort((a, b) => (a.priority ?? Number.MAX_SAFE_INTEGER) - (b.priority ?? Number.MAX_SAFE_INTEGER))
      .reduce<TokensState>(
        (acc, list) => {
          // Skip processing tokens from blocked lists (geo-blocked or consent required)
          const sourceKey = getSourceAsKey(list.source)
          if (blockedListSources.has(sourceKey)) {
            return acc
          }

          const isListEnabled = listsEnabledState[list.source] || selectedLists?.includes(list.source.toLowerCase())
          const lpTokenProvider = list.lpTokenProvider

          list.list.tokens.forEach((token) => {
            const tokenInfo = parseTokenInfo(chainId, token)
            const tokenAddressKey = tokenInfo?.address.toLowerCase()

            if (!tokenInfo || !tokenAddressKey) return

            // Exclude dead sentinels (e.g. legacy OVM_ETH) here too, not just at
            // fetch-time sanitizeList: lists persisted before that filter shipped
            // are rebuilt from storage on load, so without this guard the dead
            // token would re-enter the map (and the USD-price queue) until the
            // next background list refresh. See isExcludedListToken.
            if (isExcludedListToken(chainId, tokenAddressKey)) return

            if (lpTokenProvider) {
              tokenInfo.lpTokenProvider = lpTokenProvider
            }

            if (isListEnabled) {
              if (!acc.activeTokens[tokenAddressKey]) {
                acc.activeTokens[tokenAddressKey] = tokenInfo
              }
            } else {
              if (!acc.inactiveTokens[tokenAddressKey]) {
                acc.inactiveTokens[tokenAddressKey] = tokenInfo
              }
            }
          })

          return acc
        },
        { activeTokens: {}, inactiveTokens: {} },
      ),
  }
})

export const activeTokensMapAtom = atom(async (get) => {
  return (await get(tokensStateAtom)).tokensState.activeTokens
})

// The local read-only probe measures just the original pair.
const hyperEvmTokens = HYPEREVM_LOCAL ? [HYPEREVM_USDT0] : HYPEREVM_TOKENS

/**
 * Returns a list of tokens that are active and sorted alphabetically
 * The list includes: native token, user added tokens, optional favorite tokens and tokens from active lists
 * Native token is always the first element in the list
 */
export const allActiveTokensAtom = atom(async (get) => {
  const { chainId, enableLpTokensByDefault, hideFavoriteTokens } = get(environmentAtom)
  if (HYPEREVM_ENABLED && chainId === HYPEREVM_CHAIN_ID) {
    return { tokens: [NATIVE_CURRENCIES[chainId], ...hyperEvmTokens], chainId }
  }
  const userAddedTokens = get(userAddedTokensAtom)
  const favoriteTokensState = get(favoriteTokensAtom)
  const isTokenListsUpdating = get(tokenListsUpdatingAtom)

  const { tokensState: tokensMap, listsCount } = await get(tokensStateAtom)
  const nativeToken = NATIVE_CURRENCIES[chainId]

  /**
   * Wait till token lists loaded
   */
  if (!isTokenListsUpdating ? false : listsCount === 0) {
    return { tokens: [], chainId }
  }

  const lpTokens = enableLpTokensByDefault
    ? Object.keys(tokensMap.inactiveTokens).reduce<TokensMap>((acc, key) => {
        const token = tokensMap.inactiveTokens[key]

        if (token.lpTokenProvider) {
          acc[key] = token
        }

        return acc
      }, {})
    : null

  /**
   * Order is important!
   * The end of the array has the highest priority.
   * It means that activeTokens should take precedence over favoriteTokens
   */
  const tokenSources = lpTokens ? [lpTokens] : []

  if (!hideFavoriteTokens) {
    tokenSources.push(lowerCaseTokensMap(favoriteTokensState[chainId]))
  }

  tokenSources.push(lowerCaseTokensMap(userAddedTokens[chainId] || {}), tokensMap.activeTokens)

  if (nativeToken) {
    tokenSources.push({ [nativeToken.address.toLowerCase()]: nativeToken as TokenInfo })
  }

  // Final exclusion pass over the merged sources. tokensStateAtom already drops
  // excluded tokens from list-derived entries, but favorites and user-added
  // tokens are merged here straight from persisted state and bypass that guard.
  // Without this, a user who favorited or manually imported the dead OVM_ETH
  // before the exclusion shipped could still shadow native ETH in the symbol
  // map and enqueue a 0xDead USD-price lookup.
  const tokens = tokenMapToListWithLogo(tokenSources, chainId).filter(
    (token) => !isExcludedListToken(chainId, token.address),
  )

  return { tokens, chainId }
})

export const inactiveTokensAtom = atom(async (get) => {
  const { chainId } = get(environmentAtom)
  const { tokensState: tokensMap } = await get(tokensStateAtom)

  return tokenMapToListWithLogo([tokensMap.inactiveTokens], chainId)
})

export const tokensByAddressAtom = atom(async (get) => {
  const activeTokens = await get(allActiveTokensAtom)

  const tokens = activeTokens.tokens.reduce<TokensByAddress>((acc, token) => {
    acc[token.address.toLowerCase()] = token
    return acc
  }, {})

  return {
    tokens,
    chainId: activeTokens.chainId,
  }
})

export const tokensBySymbolAtom = atom(async (get) => {
  const { tokens, chainId } = await get(allActiveTokensAtom)
  const tokensBySymbol = tokens.reduce<TokensBySymbol>((acc, token) => {
    if (!token.symbol) return acc

    const symbol = token.symbol.toLowerCase()

    acc[symbol] = acc[symbol] || []

    acc[symbol].push(token)

    return acc
  }, {})

  return { tokens: tokensBySymbol, chainId } as TokensBySymbolState
})
