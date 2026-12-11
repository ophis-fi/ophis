import { useCallback, useEffect, useId, useMemo, useRef, useState, type RefObject } from 'react'

const focusable = 'button, a, [role="button"]'

function describe(owner: Element, id: string): () => void {
  const ids = (): string[] => (owner.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean)
  owner.setAttribute('aria-describedby', [...ids(), id].join(' '))
  return () => {
    const remaining = ids().filter((value) => value !== id)
    if (remaining.length) owner.setAttribute('aria-describedby', remaining.join(' '))
    else owner.removeAttribute('aria-describedby')
  }
}

// The portal is outside the token row. Place its source link next in the row's tab order.
function moveFocusOnTab(event: KeyboardEvent, owner: HTMLElement, link: HTMLAnchorElement): void {
  if (event.target === owner && !event.shiftKey) {
    event.preventDefault()
    link.focus()
  } else if (event.target === link) {
    if (event.shiftKey) event.preventDefault()
    owner.focus()
  }
}

interface BadgePopover {
  show: boolean
  standalone: boolean
  ref: RefObject<HTMLSpanElement | null>
  panel: RefObject<HTMLSpanElement | null>
  sourceLink: RefObject<HTMLAnchorElement | null>
  tooltipId: string
  open(): void
  leave(): void
  closeUnlessInside(target: EventTarget | null): void
}

export function useAssetBadgePopover(): BadgePopover {
  const [show, setShow] = useState(false)
  const [standalone, setStandalone] = useState(false)
  const ref = useRef<HTMLSpanElement>(null)
  const panel = useRef<HTMLSpanElement>(null)
  const sourceLink = useRef<HTMLAnchorElement>(null)
  const tooltipId = useId()
  const closeTimer = useRef<number | undefined>(undefined)
  const open = useCallback((): void => {
    window.clearTimeout(closeTimer.current)
    setShow(true)
  }, [])
  const leave = useCallback((): void => {
    if (ref.current?.closest(focusable)?.matches(':focus') || panel.current?.contains(document.activeElement)) return
    window.clearTimeout(closeTimer.current)
    closeTimer.current = window.setTimeout(() => setShow(false), 300)
  }, [])

  useEffect(() => {
    // TokenSymbol also lives inside token-selection buttons. Reuse their focus
    // instead of nesting another focusable control inside a button or link.
    const parent = ref.current?.parentElement?.closest<HTMLElement>(focusable)
    setStandalone(!parent)
    const close = (event: FocusEvent): void => {
      if (!(event.relatedTarget instanceof Node && panel.current?.contains(event.relatedTarget))) setShow(false)
    }
    parent?.addEventListener('focus', open)
    parent?.addEventListener('blur', close)
    return () => {
      window.clearTimeout(closeTimer.current)
      parent?.removeEventListener('focus', open)
      parent?.removeEventListener('blur', close)
    }
  }, [open])

  useEffect(() => {
    const owner = ref.current?.closest<HTMLElement>(focusable) ?? ref.current
    if (!show || !owner) return
    const removeDescription = describe(owner, tooltipId)
    const keyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Tab' && sourceLink.current) {
        moveFocusOnTab(event, owner, sourceLink.current)
      } else if (event.key === 'Escape') {
        if (panel.current?.contains(document.activeElement)) owner.focus()
        event.stopPropagation()
        setShow(false)
      }
    }
    const pointerDown = (event: PointerEvent): void => {
      if (
        event.target instanceof Node &&
        !ref.current?.contains(event.target) &&
        !panel.current?.contains(event.target)
      ) {
        setShow(false)
      }
    }
    document.addEventListener('pointerdown', pointerDown)
    document.addEventListener('keydown', keyDown, true)
    return () => {
      removeDescription()
      document.removeEventListener('pointerdown', pointerDown)
      document.removeEventListener('keydown', keyDown, true)
    }
  }, [show, tooltipId])
  const closeUnlessInside = useCallback((target: EventTarget | null): void => {
    if (
      target instanceof Node &&
      (panel.current?.contains(target) || ref.current?.closest(focusable)?.contains(target))
    )
      return
    setShow(false)
  }, [])
  return useMemo(
    () => ({ show, standalone, ref, panel, sourceLink, tooltipId, open, leave, closeUnlessInside }),
    [show, standalone, tooltipId, open, leave, closeUnlessInside],
  )
}
