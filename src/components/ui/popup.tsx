import type { SerializedStyles } from '@emotion/react'
import type { ComponentChildren, FunctionComponent, RefObject, TargetedEvent } from 'preact'

import { css } from '@emotion/react'
import { ChevronRight } from 'lucide-react'
import { createPortal } from 'preact/compat'
import { useLayoutEffect, useRef } from 'preact/hooks'
import { Link } from 'wouter'

import { consumeCardMenuReturnTarget, restoreFocusToCardStop } from '../../navigation/spatial'
import { getFullscreenElement } from '../../player/fullscreen'
import { fknInsetTop, subscribeFknInsetTop } from '../../player/miniplayer-size'
import { useBackCloses } from './back-closes'

const dialogPanel = (element: HTMLElement | null | undefined) => element?.closest<HTMLElement>('[data-dialog-panel]')

/**
 * Hears each press, of a mouse as it goes down and of a finger as it lifts. Android's Back by a swipe from the edge begins as
 * a touch of the page and never lifts there (Chrome 149, 2026-12-26), so what is open stays for that Back to close.
 */
export const onPress = (target: Document, listener: (event: Event) => void, capture = false) => {
  const stop = new AbortController()
  const options = { capture, signal: stop.signal }
  // a finger that was down before may have opened by its hold what a press would close
  let touched = false
  target.addEventListener('pointerdown', event => {
    touched = event.pointerType === 'touch'
    if (!touched) listener(event)
  }, options)
  target.addEventListener('touchend', event => {
    if (touched) listener(event)
  }, options)
  return () => stop.abort()
}

/**
 * `panelRef` is for a panel drawn outside `rootRef`, as an anchored Popup is: a press inside either keeps it open. The
 * listeners are in place as the panel is drawn, so an Escape or a press that comes before the next paint closes it too.
 */
export const useDismiss = (
  { open, suspended, onClose, rootRef, panelRef, triggerRef, targetDocument }: {
    open: boolean
    /** While something opened out of the panel lies over it. */
    suspended?: boolean
    onClose: () => void
    rootRef: RefObject<HTMLElement | null>
    panelRef?: RefObject<HTMLElement | null>
    triggerRef?: RefObject<HTMLElement | null>
    targetDocument?: Document
  },
) => {
  useBackCloses(open, onClose)
  useLayoutEffect(() => {
    if (!open || suspended) return
    const doc = rootRef.current?.ownerDocument ?? panelRef?.current?.ownerDocument ?? targetDocument ?? document
    const stopPresses = onPress(doc, event => {
      const target = event.target as Node | null
      if (target && (rootRef.current?.contains(target) || panelRef?.current?.contains(target))) return
      consumeCardMenuReturnTarget(triggerRef?.current)
      onClose()
    })
    const onKeyDown = (event: Event) => {
      if (!('key' in event) || event.key !== 'Escape') return
      const active = doc.activeElement
      const inside = Boolean(active && (rootRef.current?.contains(active) || panelRef?.current?.contains(active)))
      event.stopPropagation()
      onClose()
      if (inside) {
        const cardTarget = consumeCardMenuReturnTarget(triggerRef?.current)
        if (cardTarget) restoreFocusToCardStop(cardTarget)
        else triggerRef?.current?.focus()
      }
    }
    // Escape closes the inner menu before it can reach the dialog's document listener.
    const keyTarget = dialogPanel(panelRef?.current) ?? doc
    keyTarget.addEventListener('keydown', onKeyDown)
    return () => {
      stopPresses()
      keyTarget.removeEventListener('keydown', onKeyDown)
    }
  }, [open, suspended, onClose, rootRef, panelRef, triggerRef, targetDocument])
}

const popupStyle = css`
  position: absolute;
  top: calc(100% + 0.8rem);
  min-width: 20rem;
  max-height: 70vh;
  padding: 0.8rem 0;
  overflow-y: auto;
  border-radius: 1.2rem;
  background: var(--bg-menu);
  box-shadow: var(--shadow-menu);
  z-index: var(--z-popup);

  &.align-end {
    right: 0;
  }

  &.align-start {
    left: 0;
  }

  /* as wide as its widest unbreakable row, like a panel in place, so a long title wraps rather than stretching the menu
     across the page */
  &.anchored {
    position: fixed;
    width: min-content;
  }

  /* youtube.com's player menu, measured 2026-11-10: see-through black over the video in either theme, as wide as its
     longest row */
  &.media {
    --bg-menu: rgba(0, 0, 0, 0.6);
    --bg-hover: rgba(255, 255, 255, 0.1);
    --text-primary: #eeeeee;
    --shadow-menu: none;
    width: max-content;
    backdrop-filter: blur(16px);
  }

  /* the row's wash is its focus mark: Chrome rings the row a right-click focuses, where youtube.com's shows nothing */
  &.media [role^='menuitem'] {
    outline: none;
    font-size: 1.3rem;
    font-weight: 500;
  }
`

// youtube.com's gap between a menu and its button, in CSS pixels
const GAP = 8

/**
 * Returns FKN's Docked bar top inset for a popup on the page or in a dialog.
 * Neither Document PiP nor fullscreen contains the FKN bar.
 */
export const floatingTopInset = (panel: HTMLElement): number => {
  if (typeof document === 'undefined') return 0
  if (panel.ownerDocument !== document || (panel.parentElement !== document.body && !dialogPanel(panel))) return 0
  return getFullscreenElement() ? 0 : fknInsetTop()
}

/** Moves a panel sideways as far as it takes to stay `gap` px inside the viewport, and clear of a turned phone's camera. */
export const placeAcross = (panel: HTMLElement, left: number, gap: number) => {
  const room = panel.ownerDocument.documentElement.clientWidth - panel.offsetWidth - gap
  panel.style.left = `clamp(${gap}px + env(safe-area-inset-left, 0px), ${left}px, ${room}px - env(safe-area-inset-right, 0px))`
}

const place = (panel: HTMLElement, anchor: HTMLElement, align: 'start' | 'end', side: 'below' | 'above') => {
  const topEdge = floatingTopInset(panel)
  const button = anchor.getBoundingClientRect()
  const { clientWidth: width, clientHeight: height } = panel.ownerDocument.documentElement
  const usableHeight = Math.max(0, height - topEdge)
  // scrollHeight is the whole list even while an earlier max-height cuts it short
  const wanted = Math.min(panel.scrollHeight, usableHeight * 0.7)
  const belowTop = Math.max(topEdge, button.bottom + GAP)
  const room = { below: height - belowTop, above: button.top - topEdge - GAP }
  const other = side === 'below' ? 'above' : 'below'
  const chosen = wanted <= room[side] ? side : wanted <= room[other] || room[other] > room[side] ? other : side
  panel.style.maxHeight = `${Math.max(Math.min(usableHeight * 0.7, room[chosen]), 0)}px`
  panel.style.top = chosen === 'below' ? `${belowTop}px` : 'auto'
  panel.style.bottom = chosen === 'above' ? `${height - button.top + GAP}px` : 'auto'
  const startLeft = button.left
  const endLeft = button.right - panel.offsetWidth
  const left = align === 'start'
    ? (startLeft + panel.offsetWidth <= width ? startLeft : endLeft)
    : (endLeft >= 0 ? endLeft : startLeft)
  placeAcross(panel, left, GAP)
}

export type Point = { x: number, y: number }

// youtube.com's player menu opens 1 px down and right of the pointer and, short of room, slides back inside the
// viewport rather than flipping (measured 2026-11-10)
const placeAt = (panel: HTMLElement, { x, y }: Point) => {
  const topEdge = floatingTopInset(panel)
  const maxTop = Math.max(topEdge, panel.ownerDocument.documentElement.clientHeight - panel.offsetHeight)
  panel.style.top = `${Math.max(topEdge, Math.min(y + 1, maxTop))}px`
  placeAcross(panel, x + 1, 0)
}

/**
 * A menu panel. Without `anchor` or `at` it sits in place under its positioned parent, lined up with its `align` edge.
 *
 * With `anchor` it is drawn on the owning dialog panel or document.body at a fixed position, so no scrolling row can clip it or scroll to it: it
 * opens on `side` of the anchor unless only the other side has the room, lines its `align` edge up with the anchor's
 * unless that leaves the viewport, keeps 8px from the viewport's sides, and follows the anchor as anything scrolls or
 * resizes. Keeping it in the dialog places it above the scrim and inside the focus trap.
 * `onKeyDown` handles keys that no longer reach the anchor's ancestors.
 *
 * With `at` it is drawn the same way at that viewport point, as youtube.com's player menu opens at the pointer. `at`
 * is read again on every scroll and resize, so a point taken relative to an element follows it.
 *
 * In fullscreen it is drawn on the fullscreen element rather than the body, since nothing outside that element shows.
 * `media` gives it youtube.com's player menu look.
 */
export const Popup = (
  { align = 'end', side = 'below', anchor, at, media = false, role = 'menu', targetDocument, panelRef, onKeyDown, label, children, class: className, panelCss }: {
    align?: 'start' | 'end'
    side?: 'below' | 'above'
    anchor?: RefObject<HTMLElement | null>
    at?: () => Point
    media?: boolean
    role?: 'menu' | 'dialog'
    targetDocument?: Document
    panelRef?: RefObject<HTMLDivElement | null>
    onKeyDown?: (event: KeyboardEvent) => void
    label: string
    children: ComponentChildren
    class?: string
    panelCss?: SerializedStyles
  },
) => {
  const point = useRef(at)
  point.current = at
  const floating = Boolean(anchor ?? at)
  const portalDocument = targetDocument ?? anchor?.current?.ownerDocument ?? document
  // where the panel is drawn, which full screen changes under an open one: it is then a new element, to be placed again
  const root = dialogPanel(anchor?.current) ?? (portalDocument === document
    ? (getFullscreenElement() ?? document.body)
    : (portalDocument.fullscreenElement ?? portalDocument.body))

  useLayoutEffect(() => {
    const panel = panelRef?.current
    const trigger = anchor?.current
    if (!panel || (!trigger && !point.current)) return
    const win = panel.ownerDocument.defaultView ?? window
    const Observer = (win as Window & typeof globalThis).ResizeObserver ?? ResizeObserver
    const position = () => {
      if (point.current) placeAt(panel, point.current())
      else if (trigger) place(panel, trigger, align, side)
    }
    position()
    let frame: number | undefined
    const update = () => {
      if (frame !== undefined) return
      frame = win.requestAnimationFrame(() => {
        frame = undefined
        position()
      })
    }
    // capture, because a scroll of the row or of any other box does not bubble
    win.addEventListener('scroll', update, { capture: true, passive: true })
    win.addEventListener('resize', update)
    const observer = new Observer(update)
    observer.observe(panel)
    const unsubscribeInset = panel.ownerDocument === document ? subscribeFknInsetTop(update) : undefined
    return () => {
      if (frame !== undefined) win.cancelAnimationFrame(frame)
      win.removeEventListener('scroll', update, { capture: true })
      win.removeEventListener('resize', update)
      observer.disconnect()
      unsubscribeInset?.()
    }
  }, [anchor, panelRef, align, side, root])

  // It is drawn at the end of the page, out of reach of Tab from its button. Whoever opened it by a key is taken into it, and once
  // more when what had the focus is gone, as "Start a room" is once there is one.
  const byKey = useRef<boolean | undefined>(undefined)
  useLayoutEffect(() => {
    const panel = panelRef?.current
    const trigger = anchor?.current
    if (!panel || !trigger) return
    const entering = byKey.current === undefined && role === 'dialog'
    byKey.current ??= trigger.matches(':focus-visible')
    const { activeElement, body } = panel.ownerDocument
    if (!byKey.current || (!entering && activeElement !== body)) return
    const target = panel.querySelector<HTMLElement>('[role^="menuitem"]') ?? panel
    target.focus({ preventScroll: true })
  })

  const panel = (
    <div
      css={panelCss ? [popupStyle, panelCss] : popupStyle}
      className={[floating ? 'anchored' : `align-${align}`, media ? 'media' : undefined, className].filter(part => part !== undefined).join(' ')}
      ref={panelRef}
      role={role}
      aria-label={label}
      tabIndex={anchor && role === 'dialog' ? -1 : undefined}
      onKeyDown={onKeyDown}
    >
      {children}
    </div>
  )
  return floating ? createPortal(panel, root) : panel
}

const itemStyle = css`
  width: 100%;
  min-height: 4rem;
  display: flex;
  align-items: center;
  gap: 1.6rem;
  padding: 0 1.6rem;
  border: none;
  background: transparent;
  color: var(--text-primary);
  font-size: 1.4rem;
  text-align: left;
  text-decoration: none;
  cursor: pointer;
  transition: background 0.15s ease;

  &:hover:not(:disabled),
  &:focus-visible {
    background: var(--bg-hover);
  }

  &:disabled {
    opacity: 0.5;
    cursor: default;
  }

  > svg {
    flex: none;
  }

  .label {
    flex: 1;
    min-width: 0;
  }

  .detail {
    color: var(--text-secondary);
    white-space: nowrap;
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }

  .menu-switch {
    position: relative;
    flex: none;
    width: 3.6rem;
    height: 2rem;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.25);
    transition: background 0.15s ease;
  }

  .menu-switch.on {
    background: var(--action-fill);
  }

  .menu-switch-thumb {
    position: absolute;
    top: 0.2rem;
    left: 0.2rem;
    width: 1.6rem;
    height: 1.6rem;
    border-radius: 50%;
    background: #ffffff;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.4);
    transition: transform 0.15s ease, background 0.15s ease;
  }

  .menu-switch.on .menu-switch-thumb {
    transform: translateX(1.6rem);
    background: var(--action-ink);
  }

  .menu-chevron {
    flex: none;
    margin-left: -0.6rem;
    opacity: 0.85;
  }
`

export const MenuItem = (
  { icon: Icon, detail, disabled, selected, toggle, submenu, role = 'menuitem', href, onSelect, children }: {
    icon?: FunctionComponent<{ size?: number, strokeWidth?: number }>
    detail?: string
    disabled?: boolean
    selected?: boolean
    toggle?: boolean
    submenu?: boolean
    role?: 'menuitem' | 'menuitemcheckbox'
    href?: string
    onSelect?: () => void
    children: ComponentChildren
  },
) => {
  const content = (
    <>
      {Icon ? <Icon size={20} strokeWidth={1.5} /> : undefined}
      <span className='label'>{children}</span>
      {detail ? <span className={toggle ? 'detail sr-only' : 'detail'}>{detail}</span> : undefined}
      {toggle
        ? (
          <span className={selected ? 'menu-switch on' : 'menu-switch'} aria-hidden='true'>
            <span className='menu-switch-thumb' />
          </span>
        )
        : undefined}
      {submenu ? <ChevronRight size={16} strokeWidth={1.8} className='menu-chevron' aria-hidden='true' /> : undefined}
    </>
  )

  if (href && !disabled) {
    return (
      <Link
        href={href}
        css={itemStyle}
        role={role}
        aria-checked={selected}
        onKeyDown={(event: KeyboardEvent) => {
          if (event.key === ' ') {
            event.preventDefault()
            ;(event.currentTarget as HTMLElement).click()
          }
        }}
        onClick={onSelect}
      >
        {content}
      </Link>
    )
  }

  return (
    <button
      type='button'
      css={itemStyle}
      role={role}
      aria-checked={selected}
      disabled={disabled}
      onClick={toggle ? (event: TargetedEvent<HTMLButtonElement>) => {
        // Keep arrow keys and Escape in the open menu after a pointer activation.
        event.currentTarget.focus({ preventScroll: true })
        onSelect?.()
      } : onSelect}
    >
      {content}
    </button>
  )
}

const dividerStyle = css`
  height: 1px;
  margin: 0.8rem 0;
  background: var(--border-subtle);
`

export const MenuDivider = () => <div css={dividerStyle} role='separator' />
