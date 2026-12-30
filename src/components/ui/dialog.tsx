import type { ComponentChildren, TargetedEvent } from 'preact'

import { css } from '@emotion/react'
import { X } from 'lucide-react'
import { createPortal } from 'preact/compat'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'

import { KB_CARD_ATTR, restoreFocusToCardStop } from '../../navigation/spatial'
import { getFullscreenElement } from '../../player/fullscreen'
import { syncDocumentPipStyles } from '../../player/session'
import { useBackCloses } from './back-closes'

const style = css`
  position: fixed;
  inset: var(--fkn-inset-top, 0px) 0 0;
  z-index: var(--z-dialog);
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  place-items: center;
  padding: 2.4rem max(2.4rem, env(safe-area-inset-right, 0px)) 2.4rem max(2.4rem, env(safe-area-inset-left, 0px));

  /* Lead with * so Emotion's compat pass keeps :fullscreen on the ancestor rather than prefixing it with &. */
  *:fullscreen & {
    --fkn-inset-top: 0px;
  }

  *:-webkit-full-screen & {
    --fkn-inset-top: 0px;
  }

  .scrim {
    position: absolute;
    inset: 0;
    background: var(--bg-scrim);
  }

  .panel {
    position: relative;
    width: 100%;
    max-width: 48rem;
    max-height: calc(100vh - 4.8rem - var(--fkn-inset-top, 0px));
    display: flex;
    flex-direction: column;
    border-radius: 1.2rem;
    background: var(--bg-menu);
    box-shadow: var(--shadow-menu);
  }

  .panel.wide {
    max-width: 96rem;
  }

  &.bottom-sheet {
    align-items: end;
    padding: 0;
  }

  &.bottom-sheet > .panel {
    min-width: 0;
    max-width: 70rem;
    height: min(72vh, calc(100vh - var(--header-bottom, 5.6rem)));
    height: min(72dvh, calc(100dvh - var(--header-bottom, 5.6rem)));
    max-height: none;
    border-radius: 1.6rem 1.6rem 0 0;
  }

  &.bottom-sheet > .panel > .body {
    padding: 0 0 env(safe-area-inset-bottom, 0px);
    height: 100%;
    overflow: hidden;
  }

  @media (max-height: 500px) {
    &.bottom-sheet > .panel {
      height: calc(100dvh - var(--fkn-inset-top, 0px));
    }
  }

  .head {
    display: flex;
    align-items: center;
    gap: 1.6rem;
    padding: 1.6rem 1.6rem 1.2rem 2.4rem;
  }

  .heading {
    flex: 1;
    min-width: 0;
    font-size: 2rem;
    font-weight: 500;
    color: var(--text-primary);
  }

  .close {
    flex: none;
    width: 4rem;
    height: 4rem;
    display: flex;
    align-items: center;
    justify-content: center;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: var(--text-primary);
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .close:hover {
    background: var(--bg-hover);
  }

  > .panel > .body {
    min-height: 0;
    overflow-y: auto;
    padding: 0 2.4rem 2.4rem;
    color: var(--text-primary);
  }

  @media (max-height: 400px) {
    &.with-frame { padding-block: 0.4rem; }
    &.with-frame > .panel { max-height: calc(100dvh - 0.8rem - var(--fkn-inset-top, 0px)); }
    &.with-frame > .panel > .head { padding: 0.4rem 0.8rem 0.4rem 1.6rem; }
    &.with-frame > .panel > .body { padding: 0 0.8rem 0.8rem; }
  }
`

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled, [hidden]), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'

/** Give the dialog a return target even when a pointer click leaves focus on the page. */
export const openDialogFromButton = (open: () => void) => (event: TargetedEvent<HTMLButtonElement>) => {
  event.currentTarget.focus({ preventScroll: true })
  open()
}

type DialogProps = {
  title: string
  onClose: () => void
  /** Escape's own action, where it differs from the close button's and a click beside the dialog. */
  onEscape?: () => void
  children: ComponentChildren
  wide?: boolean
  closeButton?: boolean
  bottomSheet?: boolean
  /** Reserve space for a framed player and catch Tab as it leaves the frame. */
  withFrame?: boolean
  /** The content has its own title and close button. */
  ownHeader?: boolean
}

const DialogWindow = ({ title, onClose, onEscape = onClose, children, wide = false, closeButton = true, bottomSheet = false, ownHeader, withFrame }: DialogProps) => {
  const panelRef = useRef<HTMLDivElement>(null)
  // often a new function at each draw, for which the effect below must not run again and take the focus
  const escape = useRef(onEscape)
  escape.current = onEscape

  // a layout effect, so Escape and the focus trap are live before the dialog first paints
  useLayoutEffect(() => {
    const panel = panelRef.current
    // the Document PiP window's for a dialog opened there
    const doc = panel?.ownerDocument ?? document
    // its rules went into the page's sheet: copied over now, they are there before the focus below lays the panel out
    if (doc !== document) syncDocumentPipStyles()
    const previous = doc.activeElement as HTMLElement | null
    // Not `first?.focus() ?? panel?.focus()`: focus() returns undefined, so `??` always evaluated its right side too
    const first = panel?.querySelector<HTMLElement>(FOCUSABLE)
    if (first) first.focus()
    else panel?.focus()
    const previousOverflow = doc.body.style.overflow
    doc.body.style.overflow = 'hidden'
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return
      if (event.key === 'Escape') {
        event.stopPropagation()
        escape.current()
        return
      }
      if (event.key !== 'Tab' || !panel) return
      const focusable = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)]
      if (focusable.length === 0) return
      const first = focusable[0]!
      const last = focusable[focusable.length - 1]!
      const active = doc.activeElement
      if (event.shiftKey && (active === first || active === panel)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && active === last) {
        event.preventDefault()
        first.focus()
      }
    }
    doc.addEventListener('keydown', onKeyDown)
    return () => {
      doc.removeEventListener('keydown', onKeyDown)
      doc.body.style.overflow = previousOverflow
      if (previous?.hasAttribute(KB_CARD_ATTR)) restoreFocusToCardStop(previous)
      // A different Short may already be in view when its predecessor closes a dialog.
      else previous?.focus({ preventScroll: true })
    }
  }, [])

  return (
    <div css={style} className={bottomSheet ? 'bottom-sheet' : withFrame ? 'with-frame' : undefined}>
      <div className='scrim' onClick={onClose} />
      <div className={wide ? 'panel wide' : 'panel'} ref={panelRef} role='dialog' aria-modal='true' aria-label={title} tabIndex={-1} data-dialog-panel=''>
        {!ownHeader && (
          <div className='head'>
            <h2 className='heading'>{title}</h2>
            {closeButton
              ? (
                <button type='button' className='close' aria-label='Close' onClick={onClose}>
                  <X size={24} strokeWidth={1.5} />
                </button>
              )
              : undefined}
          </div>
        )}
        <div className='body'>{children}</div>
      </div>
      {withFrame && (
        <span
          tabIndex={0}
          style={{ position: 'absolute' }}
          onFocus={() => panelRef.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus({ preventScroll: true })}
        />
      )}
    </div>
  )
}

/**
 * A window over the whole page, whatever it is opened from: it is drawn at the end of the document, or of what fills the
 * screen, so its opener's level, hover and scrolling row do not hold it.
 */
export const Dialog = (props: DialogProps) => {
  const place = useRef<HTMLSpanElement>(null)
  const [host, setHost] = useState<Element>()
  // here and not in the window, which comes a moment later: what an opener adds for a second window lies on top of this one
  useBackCloses(true, props.onClose)
  useLayoutEffect(() => {
    const { ownerDocument } = place.current!
    setHost(getFullscreenElement(ownerDocument) ?? ownerDocument.body)
  }, [])
  return host ? createPortal(<DialogWindow {...props} />, host) : <span ref={place} hidden />
}

export default Dialog
