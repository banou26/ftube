import type { LiveChatEmoji } from '../generated/graphql'

import { css } from '@emotion/react'
import { Smile } from 'lucide-react'
import { createPortal, Suspense } from 'preact/compat'
import { useCallback, useLayoutEffect, useRef, useState } from 'preact/hooks'

import { getFullscreenElement } from '../player/fullscreen'
import { subscribeFknInsetTop } from '../player/miniplayer-size'
import { useSetting } from '../settings'
import { emojiPickerMetrics } from './emoji-picker-settings'
import { lazyRoute } from './lazy-route'
import { ErrorBoundary } from './ui/error-boundary'
import { floatingTopInset, useDismiss } from './ui/popup'

// it holds the names and search words of 1,900 emojis, which a page with a comment box needs once somebody opens it
const EmojiPickerPanel = lazyRoute(() => import('./emoji-picker').then(({ EmojiPickerPanel }) => ({ default: EmojiPickerPanel })))

export type CustomEmoji = LiveChatEmoji

type CssCustomVars = Record<`--${string}`, string>

const triggerStyle = css`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 3.6rem;
  height: 3.6rem;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;

  &:hover:not(:disabled),
  &[aria-expanded='true'] {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  &:disabled {
    opacity: 0.5;
    cursor: default;
  }
`

const popoverStyle = css`
  position: fixed;
  width: min(var(--emoji-popover-width, 34rem), calc(100vw - 1.6rem));
  border: 1px solid var(--border);
  border-radius: 1.2rem;
  background: var(--bg-menu);
  box-shadow: var(--shadow-menu);
  overflow: hidden;
  z-index: calc(var(--z-dialog) + 1);
`

const GAP = 8

const placePanel = (panel: HTMLElement, trigger: HTMLElement) => {
  const topEdge = floatingTopInset(panel)
  const anchor = trigger.getBoundingClientRect()
  const { clientWidth: width, clientHeight: height } = panel.ownerDocument.documentElement
  const belowTop = Math.max(topEdge + GAP, anchor.bottom + GAP)
  const roomBelow = height - belowTop
  const roomAbove = anchor.top - topEdge - GAP
  const wanted = panel.offsetHeight || 340
  const below = wanted <= roomBelow || roomBelow >= roomAbove
  if (below) {
    panel.style.top = `${belowTop}px`
    panel.style.bottom = 'auto'
  } else if (anchor.top - GAP - wanted < topEdge + GAP) {
    panel.style.top = `${topEdge + GAP}px`
    panel.style.bottom = 'auto'
  } else {
    panel.style.top = 'auto'
    panel.style.bottom = `${height - anchor.top + GAP}px`
  }
  const maxLeft = Math.max(GAP, width - panel.offsetWidth - GAP)
  panel.style.left = `${Math.max(GAP, Math.min(anchor.left, maxLeft))}px`
}

/** Button opening a portalled YouTube-style Unicode and optional channel custom emoji picker beside the trigger. */
export const EmojiButton = ({
  onPick,
  disabled = false,
  customEmojis = [],
  includeYoutubeEmojis = false,
  label = 'Insert emoji',
  closeOnPick,
}: {
  onPick: (emoji: string) => void
  disabled?: boolean
  customEmojis?: readonly CustomEmoji[]
  includeYoutubeEmojis?: boolean
  label?: string
  closeOnPick?: boolean
}) => {
  const pickerSettings = useSetting('emojiPicker')
  const metrics = emojiPickerMetrics(pickerSettings)
  const shouldCloseOnPick = closeOnPick ?? pickerSettings.closeOnPick
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const close = useCallback(() => setOpen(false), [])

  useDismiss({ open, onClose: close, rootRef, panelRef, triggerRef })

  // Capture Escape synchronously before paint ahead of parent Dialog listeners so only this floating picker closes
  useLayoutEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
      triggerRef.current?.focus()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [open])

  useLayoutEffect(() => {
    const panel = panelRef.current
    const trigger = triggerRef.current
    if (!open || !panel || !trigger) return
    const position = () => placePanel(panel, trigger)
    position()
    let frame: number | undefined
    const schedule = () => {
      if (frame !== undefined) return
      frame = requestAnimationFrame(() => {
        frame = undefined
        position()
      })
    }
    window.addEventListener('scroll', schedule, { capture: true, passive: true })
    window.addEventListener('resize', schedule)
    const observer = new ResizeObserver(schedule)
    observer.observe(panel)
    const unsubscribeInset = panel.ownerDocument === document ? subscribeFknInsetTop(schedule) : undefined
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame)
      window.removeEventListener('scroll', schedule, { capture: true })
      window.removeEventListener('resize', schedule)
      observer.disconnect()
      unsubscribeInset?.()
    }
  }, [open, customEmojis.length, includeYoutubeEmojis, metrics.popoverWidthRem, metrics.popoverHeightRem])

  const handlePick = (emoji: string) => {
    onPick(emoji)
    if (shouldCloseOnPick) setOpen(false)
  }

  return (
    <div ref={rootRef}>
      <button
        ref={triggerRef}
        type='button'
        css={triggerStyle}
        aria-label={label}
        aria-expanded={open}
        aria-haspopup='dialog'
        disabled={disabled}
        onClick={() => setOpen(value => !value)}
      >
        <Smile size={18} strokeWidth={1.5} />
      </button>
      {open
        ? createPortal(
          <div
            ref={panelRef}
            css={popoverStyle}
            style={{ '--emoji-popover-width': `${metrics.popoverWidthRem}rem` } as CssCustomVars}
            role='dialog'
            aria-label='Emoji picker'
          >
            <ErrorBoundary>
              <Suspense fallback={<div style={{ height: `${metrics.popoverHeightRem}rem` }} />}>
                <EmojiPickerPanel
                  variant='popover'
                  autoFocus
                  customEmojis={customEmojis}
                  includeYoutubeEmojis={includeYoutubeEmojis}
                  pickerSettings={pickerSettings}
                  onPick={handlePick}
                />
              </Suspense>
            </ErrorBoundary>
          </div>,
          getFullscreenElement() ?? document.body,
        )
        : undefined}
    </div>
  )
}
