import { useContext } from 'react'

import { renderHook } from '@testing-library/react'

import { DesktopSwapLayout } from './DesktopSwapLayout.pure'
import { SwapChartContext } from './swapQuotePanel.context'

jest.mock('@cowprotocol/common-hooks', () => ({ useMediaQuery: () => true }))
jest.mock('./swapView.atoms', () => ({ proSwapViewAtom: jest.requireActual('jotai').atom(true) }))
jest.mock('../privateSwap/privateSwapSession.utils', () => ({ PRIVATE_SWAP_DOCUMENT: false }))

it('preserves the chart renderer while the Pro chart host stays mounted', () => {
  const { result, rerender } = renderHook(() => useContext(SwapChartContext), { wrapper: DesktopSwapLayout })
  const renderChart = result.current
  expect(renderChart).toEqual(expect.any(Function))
  rerender()
  expect(result.current).toBe(renderChart)
})
