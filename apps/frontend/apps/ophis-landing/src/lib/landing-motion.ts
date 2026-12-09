// Each illustration runs only while visible. Static markup is the fallback.
export function onPlayback(element: HTMLElement, play?: () => void, stop?: () => void): void {
  const preference = matchMedia('(prefers-reduced-motion: reduce)')
  if (!('IntersectionObserver' in window)) return
  let visible = false
  let running = false
  const update = () => {
    const next = visible && !document.hidden && !preference.matches && !document.documentElement.hasAttribute('data-motion-paused')
    if (next === running) return
    running = next
    element.dataset.playback = next ? 'playing' : 'paused'
    if (next) play?.()
    else stop?.()
  }
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; update() }).observe(element)
  document.addEventListener('visibilitychange', update)
  document.addEventListener('ophis:motion', update)
  preference.addEventListener('change', update)
}

export function animateEvery(element: HTMLElement, milliseconds: number, advance: () => void): void {
  let timer: number | undefined
  onPlayback(element, () => { timer = window.setInterval(advance, milliseconds) }, () => window.clearInterval(timer))
}

export function animateTimeline(element: HTMLElement, render: (elapsed: number) => void): void {
  let elapsed = 0
  let previous = 0
  let frame = 0
  const draw = (now: number) => {
    elapsed += Math.min(now - previous,64)
    previous = now
    render(elapsed)
    frame = requestAnimationFrame(draw)
  }
  onPlayback(element, () => {
    previous = performance.now()
    frame = requestAnimationFrame(draw)
  }, () => cancelAnimationFrame(frame))
}

const controls = document.querySelectorAll<HTMLButtonElement>('[data-motion-control]')
if ('IntersectionObserver' in window) {
  for (const control of controls) {
    control.hidden = false
    control.addEventListener('click', () => {
      const paused = document.documentElement.toggleAttribute('data-motion-paused')
      for (const button of controls) {
        button.setAttribute('aria-pressed', String(paused))
        button.textContent = paused ? 'Resume motion' : 'Pause motion'
      }
      document.dispatchEvent(new Event('ophis:motion'))
    })
  }
}
