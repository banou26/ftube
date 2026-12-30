import { css } from '@emotion/react'
import { createPortal } from 'preact/compat'
import { useEffect, useLayoutEffect, useState } from 'preact/hooks'

import { getFullscreenElement, subscribeFullscreen } from '../../player/fullscreen'
import { playerHost, syncDocumentPipStyles, usePlayerSession } from '../../player/session'

export type ToastAction = { label: string, onAction: () => void }

export type Toast = {
  id: number
  message: string
  actions: readonly ToastAction[]
}

export type ShowToastOptions = {
  durationMs?: number
  onExpire?: () => void
}

export const TOAST_DISMISS_MS = 5_000

type PendingToast = {
  timer: ReturnType<typeof setTimeout>
  onExpire?: () => void
}

let toasts: Toast[] = []
let nextId = 0
const listeners = new Set<(value: Toast[]) => void>()
const pending = new Map<number, PendingToast>()

const publish = () => {
  for (const listener of listeners) listener(toasts)
}

export const dismissToast = (id: number) => {
  const entry = pending.get(id)
  if (entry) {
    clearTimeout(entry.timer)
    pending.delete(id)
  }
  const next = toasts.filter(toast => toast.id !== id)
  if (next.length === toasts.length) return
  toasts = next
  publish()
}

export const showToast = (message: string, action: ToastAction | readonly ToastAction[] = [], options?: ShowToastOptions) => {
  const id = ++nextId
  toasts = [...toasts, { id, message, actions: [action].flat() }]
  publish()
  const durationMs = options?.durationMs ?? TOAST_DISMISS_MS
  if (Number.isFinite(durationMs)) {
    const timer = setTimeout(() => {
      const current = pending.get(id)
      if (!current) return
      pending.delete(id)
      toasts = toasts.filter(toast => toast.id !== id)
      publish()
      current.onExpire?.()
    }, durationMs)
    pending.set(id, { timer, onExpire: options?.onExpire })
  }
  return id
}

const style = css`
  position: fixed;
  left: calc(2.4rem + env(safe-area-inset-left, 0px));
  bottom: calc(2.4rem + var(--phone-bottom-inset, 0px));
  z-index: var(--z-toast);
  display: flex;
  flex-direction: column;
  gap: 0.8rem;
  pointer-events: none;

  /* Entering native fullscreen keeps the theater class. The measured bar height below takes precedence. */
  html:where(:has(.theater-fullscreen)) &,
  body > & {
    bottom: 8rem;
  }

  .toast {
    display: flex;
    align-items: center;
    gap: 1.6rem;
    min-width: 28rem;
    max-width: 44rem;
    padding: 1.4rem 1.6rem;
    border-radius: 0.4rem;
    /* A snackbar has no scrim behind it and floats over arbitrary scrolled
       content, so it uses the inverse pair rather than a raised surface: in
       light mode a --bg-menu panel would be white-on-white with only a shadow
       to separate it from the page. */
    background: var(--bg-inverse);
    color: var(--text-inverse);
    font-size: 1.4rem;
    box-shadow: var(--shadow-menu);
    pointer-events: auto;
    animation: toast-in 0.15s ease;
  }

  @keyframes toast-in {
    from {
      opacity: 0;
      transform: translateY(0.8rem);
    }

    to {
      opacity: 1;
      transform: translateY(0);
    }
  }

  .message {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  /* reaches the toast's edges, so that a thumb finds it */
  .action {
    flex: none;
    margin: -1.4rem -1.6rem -1.4rem -0.8rem;
    padding: 1.4rem 1.6rem 1.4rem 0.8rem;
    border: none;
    background: transparent;
    color: var(--accent-inverse);
    font-size: 1.4rem;
    font-weight: 500;
    text-transform: uppercase;
    cursor: pointer;
  }

  /* Leave room for both the playback bar and the phone's video actions. */
  *:fullscreen & {
    bottom: calc(var(--player-controls-clearance, 8rem) + 4.8rem + env(safe-area-inset-bottom, 0px));
  }

  *:-webkit-full-screen & {
    bottom: calc(var(--player-controls-clearance, 8rem) + 4.8rem + env(safe-area-inset-bottom, 0px));
  }

  @media (max-width: 792px) {
    left: 1.2rem;
    right: 1.2rem;
    bottom: calc(1.2rem + var(--phone-bottom-inset, 0px));

    .toast {
      min-width: 0;
      max-width: none;
    }
  }
`

export const Toasts = () => {
  const [items, setItems] = useState(toasts)
  // drawn on the full screen element while there is one, since nothing outside it shows
  const [fullscreen, setFullscreen] = useState(() => getFullscreenElement())
  const [hidden, setHidden] = useState(() => document.hidden)
  const { inDocumentPip } = usePlayerSession()
  useEffect(() => {
    listeners.add(setItems)
    setItems(toasts)
    const onFullscreen = () => setFullscreen(getFullscreenElement())
    const unsubscribe = subscribeFullscreen(onFullscreen)
    const onVisibility = () => setHidden(document.hidden)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      listeners.delete(setItems)
      unsubscribe()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  // a toast on the page behind the Document PiP window goes unseen while that window has the focus, or the page is hidden
  const pipDocument = inDocumentPip ? playerHost().ownerDocument : undefined
  const inPip = items.length > 0 && !fullscreen && pipDocument !== undefined && pipDocument !== document && (hidden || pipDocument.hasFocus())
  // after the portal drew it, before the window paints it unstyled
  useLayoutEffect(() => {
    if (inPip) syncDocumentPipStyles()
  }, [inPip, items])

  if (items.length === 0) return null

  const list = (
    // in full screen it lies in the player, which plays or pauses at a click
    <div css={style} role='status' aria-live='polite' onClick={(event: MouseEvent) => event.stopPropagation()}>
      {items.map(({ id, message, actions }) => (
        <div key={id} className='toast'>
          <span className='message'>{message}</span>
          {actions.map(({ label, onAction }) => (
            <button
              key={label}
              type='button'
              className='action'
              onClick={() => {
                dismissToast(id)
                onAction()
              }}
            >
              {label}
            </button>
          ))}
        </div>
      ))}
    </div>
  )
  if (fullscreen) return createPortal(list, fullscreen)
  return inPip ? createPortal(list, pipDocument.body) : list
}

export default Toasts
