import { css } from '@emotion/react'
import { Zap } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'preact/hooks'

import { promptExtensionInstall } from '../engine/platform'
import { readSignedIn } from '../engine/signed-in'
import { getSettings, subscribeSettings, updateSettings } from '../settings'
import { signIn } from '../sign-in'
import { openDialogFromButton } from './ui/dialog'
import { useDismiss } from './ui/popup'
import { showToast } from './ui/toast'

// the marketing page rather than a store listing: it picks the right store per browser, so this app never carries an extension id
export const EXTENSION_URL = 'https://www.fkn.app/#why'

// the content script announces itself with `data-fkn-extension` on <html>, plus this event on every flip of it
const EXPOSURE_EVENT = 'FKN_WEB_EXTENSION_MAIN_WORLD_CONTENT_SCRIPT_ENABLED_EVENT_KEY'

const exposed = () => document.documentElement.dataset.fknExtension === 'true'

// only the ABSENT case waits: the content script's loader lands a tick after document_start, which the first render can beat
const EXPOSURE_GRACE_MS = 1_000

/**
 * `undefined` while exposure is still unknown, so a caller can distinguish
 * "no extension" from "not answered yet".
 *
 * Seeded from the DOM first and only then from the last visit's answer. That
 * order is what matters: the content script runs at document_start, so an
 * exposed extension is already visible on this first render and the remembered
 * value can never contradict it. The memory only fills the gap the grace below
 * would otherwise leave, where the header would settle into its final shape
 * after paint rather than being painted in it.
 */
export const useExtensionExposed = () => {
  const [state, setState] = useState<boolean | undefined>(() =>
    exposed() || getSettings().extensionSeen
  )

  useEffect(() => {
    const read = () => {
      const now = exposed()
      setState(now)
      if (getSettings().extensionSeen !== now) updateSettings({ extensionSeen: now })
    }
    document.addEventListener(EXPOSURE_EVENT, read)
    // re-read AFTER attaching: the flag can land in the gap between the render that seeded the state and this effect
    if (exposed()) read()
    const timer = setTimeout(read, EXPOSURE_GRACE_MS)
    return () => {
      clearTimeout(timer)
      document.removeEventListener(EXPOSURE_EVENT, read)
    }
  }, [])

  return state
}

const style = css`
  position: relative;
  display: flex;
  align-items: center;
  flex: none;

  .pill {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    height: 3.6rem;
    padding: 0 1.4rem;
    border: none;
    border-radius: 1.8rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font-size: 1.4rem;
    font-weight: 500;
    line-height: 1;
    white-space: nowrap;
    cursor: pointer;
    transition: background 0.15s ease;
    /* Arrives a beat after the page rather than with it: appearing in the same
       frame as the header reads as a banner, appearing after it reads as an
       aside. */
    animation: notice-in 0.25s ease both;
  }

  .pill:hover,
  .pill[aria-expanded='true'] {
    background: var(--bg-chip-hover);
  }

  .pill svg {
    flex: none;
    color: currentColor;
  }

  @keyframes notice-in {
    from {
      opacity: 0;
    }
  }

  .panel {
    position: absolute;
    top: calc(100% + 0.8rem);
    right: 0;
    z-index: var(--z-popup);
    width: 34rem;
    max-width: calc(100vw - 3.2rem);
    padding: 1.6rem;
    border: 1px solid var(--border-subtle);
    border-radius: 1.2rem;
    background: var(--bg-menu);
    box-shadow: var(--shadow-menu);
    animation: notice-in 0.15s ease both;
  }

  .title {
    margin: 0 0 1.6rem;
    font-size: 1.5rem;
    font-weight: 500;
    color: var(--text-primary);
  }

  .actions {
    display: flex;
    align-items: center;
    gap: 0.8rem;
  }

  .install {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    height: 3.6rem;
    padding: 0 1.6rem;
    border: none;
    border-radius: 1.8rem;
    background: var(--bg-inverse);
    color: var(--text-inverse);
    font-size: 1.4rem;
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .install:hover {
    background: var(--bg-inverse-hover);
  }

  .never {
    height: 3.6rem;
    padding: 0 1.2rem;
    border: none;
    border-radius: 1.8rem;
    background: transparent;
    color: var(--text-secondary);
    font-size: 1.3rem;
    white-space: nowrap;
    cursor: pointer;
    transition: background 0.15s ease, color 0.15s ease;
  }

  .never:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  /* Icon only below this width: signed-out .end measures 599px with the labeled offer (2 * 599 + 716 = 1914px),
     so keeping the text wider than this pushes the centered 68.4rem search track off the page center line. */
  @media (max-width: 1915px) {
    .pill .label {
      display: none;
    }

    .pill {
      width: 4rem;
      height: 4rem;
      padding: 0;
      justify-content: center;
      border-radius: 50%;
      background: transparent;
    }

    .pill:hover,
    .pill[aria-expanded='true'] {
      background: var(--bg-hover);
    }
  }

  /* The narrow header keeps its middle free for FKN's folded bar at 620 px and less (header.tsx). */
  @media (max-width: 620px) {
    display: none;
  }

  /* the pill sits mid-row in the narrow header, so a panel anchored to it would
     run off the left edge */
  @media (max-width: 656px) {
    .panel {
      position: fixed;
      top: var(--header-bottom);
      right: 1.6rem;
    }
  }
`

/**
 * A one-line offer in the header for readers running without the extension, and
 * nothing at all for everyone else.
 *
 * The installing itself is the platform's job, not this component's: the button
 * hands off to the prompt inside the trusted fkn.app overlay. What lives here is
 * the part the platform cannot know, which is why THIS app is asking. That is
 * also why `startPlatform()` leaves the automatic prompt switched off: an offer
 * with a reason attached, shown once and dismissible, is a different thing from
 * a prompt that fires on every extension-gated call.
 *
 * The tone the copy has to carry is that a missing extension is the ORDINARY
 * case here and not a fault: the relay is a complete answer on its own, so this
 * is an offer, never a warning.
 */
export const ExtensionNotice = () => {
  const extension = useExtensionExposed()
  const [suggest, setSuggest] = useState(() => getSettings().suggestExtension)
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)

  useEffect(() => subscribeSettings(settings => setSuggest(settings.suggestExtension)), [])

  const onClose = useCallback(() => setOpen(false), [])
  useDismiss({ open, onClose, rootRef, triggerRef })

  // the dataset flag marks the request the way the rest of the app marks engine state, and is what the browser test asserts on
  const install = useCallback(() => {
    setOpen(false)
    document.documentElement.dataset.extensionPrompt = 'open'
    const settle = () => {
      delete document.documentElement.dataset.extensionPrompt
    }
    void promptExtensionInstall().then(
      (installed) => {
        settle()
        if (installed && !readSignedIn()) {
          showToast('FKN extension is ready.', { label: 'Sign in', onAction: signIn })
        }
      },
      (error: unknown) => {
        settle()
        console.warn('[yt-client] the FKN install prompt could not be shown', error)
        window.open(EXTENSION_URL, '_blank', 'noreferrer')
      },
    )
  }, [])

  // `undefined` is "not answered yet", and it renders as nothing
  if (extension !== false || !suggest) return null

  return (
    <div css={style} ref={rootRef}>
      <button
        type='button'
        className='pill'
        ref={triggerRef}
        aria-label='Faster with the FKN extension'
        aria-haspopup='dialog'
        aria-expanded={open}
        onClick={openDialogFromButton(() => setOpen(value => !value))}
      >
        <Zap size={18} strokeWidth={1.75} />
        <span className='label'>Faster with the FKN extension</span>
      </button>
      {open
        ? (
          <div className='panel' role='dialog' aria-label='Faster with the FKN extension'>
            <p className='title'>Faster with the FKN extension</p>
            <div className='actions'>
              <button type='button' className='install' onClick={install}>
                <Zap size={16} strokeWidth={1.75} />
                Get the extension
              </button>
              <button
                type='button'
                className='never'
                onClick={() => {
                  updateSettings({ suggestExtension: false })
                  setOpen(false)
                }}
              >
                Don't show this again
              </button>
            </div>
          </div>
        )
        : undefined}
    </div>
  )
}

export default ExtensionNotice
