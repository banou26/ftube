import { css } from '@emotion/react'
import { Gauge, Link2, Palette, SlidersHorizontal, Users, Zap } from 'lucide-react'
import { useEffect, useState } from 'preact/hooks'
import { useLocation } from 'wouter'

import { promptExtensionInstall } from '../engine/platform'
import { readSignedIn } from '../engine/signed-in'
import { watchedEarlier } from '../history/watched'
import { settingsHref } from '../routes/settings-sections'
import { getSettings, updateSettings, useSetting } from '../settings'
import { signIn } from '../sign-in'
import { useYoutubeLinks, YOUTUBE_LINK_HOSTS, YOUTUBE_LINK_REASON } from '../url-handlers'
import { usePartyPanel } from './party-widget'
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
    justify-content: center;
    gap: 0.8rem;
    width: 25rem;
    height: 3.6rem;
    padding: 0 1.2rem;
    border: none;
    border-radius: 1.8rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font-size: 1.4rem;
    font-weight: 500;
    line-height: 1;
    white-space: nowrap;
    cursor: pointer;
  }

  @media (prefers-reduced-motion: no-preference) {
    .pill {
      transition: background 0.15s ease;
      animation: notice-in 0.25s ease both;
    }
  }

  .pill:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  .label {
    overflow: hidden;
    text-overflow: ellipsis;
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

  /* Keep the search box centered when the two sides have less than 60rem each. */
  @media (max-width: 1915px) {
    .pill .label { display: none; }

    .pill:is(:hover, :focus-visible) .label {
      display: block;
      pointer-events: none;
      position: absolute;
      top: calc(100% + 0.6rem);
      padding: 0.6rem 0.9rem;
      border-radius: 0.5rem;
      color: var(--text-inverse);
      background: var(--bg-inverse);
      font-size: 1.2rem;
      line-height: 1.4;
    }

    .pill {
      width: 4rem;
      height: 4rem;
      padding: 0;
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

const features = [
  { label: 'Customize your player', icon: SlidersHorizontal, href: settingsHref('player', 'edit-player-layout') },
  { label: 'Set speed by channel', icon: Gauge, href: settingsHref('playback', 'channel-speeds') },
  { label: 'Pick an accent color', icon: Palette, href: settingsHref('appearance', 'custom-theme-color') },
]

type Offer = { label: string, icon: typeof Zap, run: () => void }

const HeaderTips = ({ offer, busy }: { offer?: Offer, busy: boolean }) => {
  const [, navigate] = useLocation()
  const { state, from, show, tip: button } = usePartyPanel()
  const [index, setIndex] = useState(0)
  const together = { label: 'Watch together', icon: Users, run: () => show(from === 'tip' ? undefined : 'tip') }
  const choices = offer ? [offer, ...features] : features
  const tips = state.status === 'idle' ? [...choices, together] : choices
  const tip = tips[index % tips.length]!
  const expanded = tip === together && from === 'tip'
  const Icon = tip.icon

  useEffect(() => {
    if (busy || expanded) return
    const timer = setInterval(() => {
      const target = button.current
      if (document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) return
      if (!target?.getClientRects().length || target.matches(':hover, :focus, :active')) return
      setIndex(current => (current + 1) % tips.length)
    }, 15_000)
    return () => clearInterval(timer)
  }, [busy, expanded, tips.length])

  return (
    <div css={style}>
      <button
        ref={button}
        type='button'
        className='pill'
        aria-label={tip.label}
        aria-disabled={busy || undefined}
        aria-haspopup={tip === together ? 'dialog' : undefined}
        aria-expanded={tip === together ? expanded : undefined}
        onClick={() => {
          if (busy) return
          if ('href' in tip) navigate(tip.href)
          else tip.run()
        }}
      >
        <Icon size={18} strokeWidth={1.75} aria-hidden='true' />
        <span className='label'>{tip.label}</span>
      </button>
    </div>
  )
}

const WithExtension = () => {
  const { supported, loading, summary, busy, runAction } = useYoutubeLinks()
  const [dismissed, setDismissed] = useState(false)
  if (loading) return null
  const offer = supported && !dismissed && summary.status === 'ok' && summary.rows.every(row => row.state === 'off')
  const enableLinks = async () => {
    const feedback = await runAction('enable', YOUTUBE_LINK_HOSTS)
    if (feedback?.status === 'dismissed') setDismissed(true)
    if (feedback?.message) showToast(feedback.message)
  }
  return (
    <HeaderTips
      key={offer ? 'links' : 'features'}
      offer={offer ? { label: YOUTUBE_LINK_REASON, icon: Link2, run: enableLinks } : undefined}
      busy={busy}
    />
  )
}

const WithoutExtension = () => {
  const [busy, setBusy] = useState(false)
  const install = () => {
    setBusy(true)
    document.documentElement.dataset.extensionPrompt = 'open'
    void promptExtensionInstall().then(
      (installed) => {
        if (installed && !readSignedIn()) {
          showToast('FKN extension is ready.', { label: 'Sign in', onAction: signIn })
        }
      },
      (error: unknown) => {
        console.warn('[yt-client] the FKN install prompt could not be shown', error)
        window.open(EXTENSION_URL, '_blank', 'noreferrer')
      },
    ).finally(() => {
      setBusy(false)
      delete document.documentElement.dataset.extensionPrompt
    })
  }

  return <HeaderTips offer={{ label: 'Faster with the FKN extension', icon: Zap, run: install }} busy={busy} />
}

export const ExtensionNotice = () => {
  const extension = useExtensionExposed()
  const suggest = useSetting('suggestExtension')
  const [known] = useState(() => readSignedIn() || watchedEarlier())

  if (!suggest || extension === undefined) return null
  return extension ? <WithExtension /> : known ? <WithoutExtension /> : null
}

export default ExtensionNotice
