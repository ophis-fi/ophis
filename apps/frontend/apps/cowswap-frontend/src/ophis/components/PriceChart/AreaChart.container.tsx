import { ReactNode, useEffect, useMemo, useRef } from 'react'

import { createChart, UTCTimestamp } from 'lightweight-charts'
import { useTheme } from 'styled-components/macro'

import type { PricePoint } from 'modules/usdAmount'

import * as styledEl from './PriceChart.styled'

const CHART_HEIGHT = 220

export function AreaChart({ points }: { points: readonly PricePoint[] }): ReactNode {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const theme = useTheme()
  // Optional access: the chart must not be the thing that throws if a surface
  // ever renders it outside a ThemeProvider.
  const textColor = theme?.text1 ?? '#ffffff'

  const seriesData = useMemo(
    () => points.map((point) => ({ time: point.time as UTCTimestamp, value: point.value })),
    [points],
  )

  useEffect(() => {
    const host = hostRef.current
    if (!host || seriesData.length === 0) return

    const chart = createChart(host, {
      width: host.clientWidth,
      height: host.clientHeight || CHART_HEIGHT,
      layout: { backgroundColor: 'transparent', textColor, fontSize: 10 },
      grid: { vertLines: { visible: false }, horzLines: { visible: false } },
      rightPriceScale: { visible: false, scaleMargins: { top: 0.1, bottom: 0.1 } },
      timeScale: { visible: false, fixLeftEdge: true, fixRightEdge: true },
      crosshair: { horzLine: { visible: false }, vertLine: { visible: false } },
      handleScroll: false,
      handleScale: false,
    })

    chart
      .addAreaSeries({
        lineColor: textColor,
        topColor: 'rgba(238, 174, 137, 0.32)',
        bottomColor: 'rgba(238, 174, 137, 0.32)',
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: false,
      })
      .setData([...seriesData])

    chart.timeScale().fitContent()

    // The explorer's chart omits this and leaks a chart per remount. The rail
    // remounts on every chain and token change, so cleaning up is not optional.
    const resize = (): void =>
      chart.applyOptions({ width: host.clientWidth, height: host.clientHeight || CHART_HEIGHT })
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : undefined
    observer?.observe(host)
    window.addEventListener('resize', resize)

    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', resize)
      chart.remove()
    }
  }, [seriesData, textColor])

  return <styledEl.ChartHost ref={hostRef} />
}
