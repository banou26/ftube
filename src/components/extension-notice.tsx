import { css } from '@emotion/react'
import { Link2, Zap } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'preact/hooks'

import { promptExtensionInstall } from '../engine/platform'
import { readSignedIn } from '../engine/signed-in'
import { watchedEarlier } from '../history/watched'
import { getSettings, updateSettings, useSetting } from '../settings'
import { signIn } from '../sign-in'
import { useYoutubeLinks, YOUTUBE_LINK_HOSTS, YOUTUBE_LINK_REASON } from '../url-handlers'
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

  .pill:hover {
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

    .pill:hover {
      background: var(--bg-hover);
    }
  }

  /* The narrow header keeps its middle free for FKN's folded bar at 620 px and less (header.tsx). */
  @media (max-width: 620px) {
    display: none;
  }
`

const INSTALL_LABEL = 'Faster with the FKN extension'

export const ExtensionNotice = () => {
  const extension = useExtensionExposed()
  const suggest = useSetting('suggestExtension')
  const links = useYoutubeLinks()
  const [known] = useState(() => readSignedIn() || watchedEarlier())
  const pendingRef = useRef(false)

  // the dataset flag marks the request the way the rest of the app marks engine state, and is what the browser test asserts on
  const install = useCallback(() => {
    if (pendingRef.current) return
    pendingRef.current = true
    document.documentElement.dataset.extensionPrompt = 'open'
    const settle = () => {
      pendingRef.current = false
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

  const enableLinks = async () => {
    const feedback = await links.runAction('enable', YOUTUBE_LINK_HOSTS)
    if (feedback?.message) showToast(feedback.message)
  }

  if (!suggest || extension === undefined) return null
  if (extension) {
    if (!links.supported || links.loading || links.summary.status !== 'ok' || !links.summary.rows.every(row => row.state === 'off')) return null
  } else if (!known) return null

  const label = extension ? YOUTUBE_LINK_REASON : INSTALL_LABEL
  const Icon = extension ? Link2 : Zap
  return (
    <div css={style}>
      <button
        type='button'
        className='pill'
        aria-label={label}
        title={label}
        disabled={extension && links.busy}
        onClick={extension ? enableLinks : install}
      >
        <Icon size={18} strokeWidth={1.75} aria-hidden='true' />
        <span className='label'>{label}</span>
      </button>
    </div>
  )
}

export default ExtensionNotice
