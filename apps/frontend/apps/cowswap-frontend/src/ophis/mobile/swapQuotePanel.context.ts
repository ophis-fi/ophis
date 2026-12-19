import { createContext, type ReactNode } from 'react'

import type { Currency } from '@cowprotocol/currency'

export const SwapChartContext = createContext<((sell: Currency | null, buy: Currency | null) => ReactNode) | null>(null)

export const SwapQuotePanelContext = createContext<HTMLDivElement | null>(null)

export const SwapBannerHostContext = createContext<HTMLDivElement | null>(null)
