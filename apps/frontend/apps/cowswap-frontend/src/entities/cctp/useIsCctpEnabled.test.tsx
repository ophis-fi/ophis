import { ReactNode } from 'react'

import { isIframe, isInjectedWidget } from '@cowprotocol/common-utils'

import { renderHook } from '@testing-library/react'
import { MemoryRouter } from 'react-router'

import { useIsCctpEnabled } from './useIsCctpEnabled'

jest.mock('@cowprotocol/common-utils', () => ({ isInjectedWidget: jest.fn(), isIframe: jest.fn() }))
jest.mock('common/state/injectedWidget.atoms', () => ({
  widgetDirectRoutesAtom: jest.requireActual('jotai').atom(true),
}))
jest.mock('@cowprotocol/common-hooks', () => ({}))
jest.mock('common/constants/featureFlags', () => ({ CCTP_ENABLED: true }))
let mockWidget = false
jest.mock('common/constants/routes', () => ({
  Routes: {
    get SWAP() {
      return mockWidget ? '/:chainId/widget/swap/:input?/:output?' : '/:chainId/swap/:input?/:output?'
    },
    get HOOKS() {
      return mockWidget ? '/:chainId/widget/swap/hooks/:input?/:output?' : '/:chainId/swap/hooks/:input?/:output?'
    },
  },
}))

it.each([
  ['/1/swap/USDC/USDC', false, true],
  ['/1/swap/hooks', false, false],
  ['/1/swap/hooks/USDC/USDC', false, false],
  ['/1/swap/USDC/USDC', true, false],
  ['/1/widget/swap/USDC/USDC', true, true],
  ['/1/widget/swap/hooks', true, false],
  ['/1/widget/limit/USDC/EURC', true, false],
  ['/1/limit/USDC/EURC', false, false],
] as const)('matches executable CCTP surface %s (framed=%s)', (path, framed, enabled) => {
  mockWidget = path.includes('/widget/')
  jest.mocked(isInjectedWidget).mockReturnValue(mockWidget)
  jest.mocked(isIframe).mockReturnValue(framed)
  const { result } = renderHook(() => useIsCctpEnabled(), {
    wrapper: ({ children }: { children: ReactNode }) => <MemoryRouter initialEntries={[path]}>{children}</MemoryRouter>,
  })
  expect(result.current).toBe(enabled)
})
