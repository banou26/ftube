import type { ComponentChildren, TargetedFocusEvent, TargetedMouseEvent } from 'preact'
import type { ClipRange } from '../player/clips'

import { css } from '@emotion/react'
import { Scissors } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'preact/hooks'

import { clampTrimRange, MIN_CLIP_MS } from '../downloads/trim'
import { FTUBE_SHARE_ORIGIN } from '../origins'
import { clampClipRange, trimRangeToClip } from '../player/clips'
import { embedCode, shortsLink, watchLink, youtubeShortsLink, youtubeWatchLink } from '../player/links'
import { playheadOf } from '../player/seek'
import { playerHost, usePlayerSession } from '../player/session'
import { loadedLiveActivitySocial, loadLiveActivitySocial, type LiveActivitySocial } from '../social/live-activity-bridge'
import { ClipRangeEditor, clipEditorStyle, useWatchClipPreview } from './clip-range-editor'
import { formatDuration } from './format'
import { Rail } from './rail'
import { useBackCloses } from './ui/back-closes'
import { Dialog } from './ui/dialog'
import { showToast } from './ui/toast'

/* youtube.com's targets, measured at 1280 and 412 px on 2026-11-10: 60 px marks in 70 px columns 8 px apart, the name
   12 px on 18 px 8 px below, and 40 px arrows centred on the marks 10 px inside the dialog's edges */
const style = css`
  display: flex;
  flex-direction: column;
  gap: 1.2rem;

  /* contained, or the dialog's column grows to the whole row and runs off a phone's screen */
  .targets {
    contain: inline-size;
    --rail-arrow-top: 1.6rem;
  }

  .targets .arrow.left {
    left: -1.4rem;
  }

  .targets .arrow.right {
    right: -1.4rem;
  }

  .target {
    width: 7rem;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.8rem;
    padding: 0.6rem 0 0.5rem;
    border: none;
    background: none;
    color: var(--text-primary);
    font: inherit;
    font-size: 1.2rem;
    line-height: 1.8rem;
    text-align: center;
    text-decoration: none;
    cursor: pointer;
  }

  .target svg {
    flex: none;
    width: 6rem;
    height: 6rem;
  }

  .quick-copy-row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.8rem;
  }

  .link-row {
    display: flex;
    gap: 0.8rem;
    align-items: center;
  }

  /* the width: WebKit counts an input's own 20 characters in the sheet's narrowest width, 3 px over a 320 px window */
  .link {
    flex: 1;
    width: 0;
    min-width: 0;
    height: 3.8rem;
    padding: 0 1.2rem;
    border: 1px solid var(--border);
    border-radius: 0.8rem;
    background: var(--bg-input);
    color: var(--text-primary);
    font-size: 1.4rem;
  }

  .copy {
    flex: none;
    height: 3.8rem;
    padding: 0 1.6rem;
    border: none;
    border-radius: 0.8rem;
    background: var(--bg-inverse);
    color: var(--text-inverse);
    font: inherit;
    font-size: 1.4rem;
    font-weight: 500;
    cursor: pointer;
  }

  .copy:hover {
    background: var(--bg-inverse-hover);
  }

  .copy.secondary {
    background: var(--bg-chip);
    color: var(--text-primary);
  }

  .copy.secondary:hover {
    background: var(--bg-chip-hover);
  }

  .youtube-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.8rem;
    padding-top: 0.2rem;
  }

  .youtube-link {
    color: var(--accent, var(--text-primary));
    font-size: 1.35rem;
    font-weight: 500;
    text-decoration: none;
  }

  .youtube-link:hover {
    text-decoration: underline;
  }

  .youtube-link:focus-visible {
    outline: 2px solid var(--focus, var(--accent, var(--text-primary)));
    outline-offset: 2px;
    border-radius: 0.4rem;
  }

  .youtube-copy {
    height: 3.2rem;
    padding: 0 1.2rem;
    font-size: 1.3rem;
  }

  .start-at {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    font-size: 1.4rem;
    color: var(--text-primary);
  }

  .embed {
    width: 100%;
    min-height: 9.6rem;
    padding: 0.8rem 1.2rem;
    border: 1px solid var(--border);
    border-radius: 0.8rem;
    background: var(--bg-input);
    color: var(--text-secondary);
    font-family: monospace;
    font-size: 1.2rem;
    resize: vertical;
  }

  .embed-options {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.8rem 1.2rem;
  }

  .embed-option {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    font-size: 1.3rem;
    color: var(--text-primary);
    cursor: pointer;
  }

  .embed-option.disabled {
    opacity: 0.5;
    cursor: default;
  }

  .embed-actions {
    display: flex;
    justify-content: flex-end;
  }

  ${clipEditorStyle}
`

// the window the sheet is in, since a write to the page's clipboard is refused while the Document PiP window has the focus
const copy = (value: string, view: Window = window) => {
  const clipboard = view.navigator.clipboard
  if (!clipboard) {
    showToast('Could not copy the link')
    return
  }
  void clipboard.writeText(value).then(
    () => showToast('Link copied to clipboard'),
    () => showToast('Could not copy the link'),
  )
}

const query = (params: Record<string, string | undefined>) =>
  Object.entries(params).flatMap(([key, value]) => value === undefined ? [] : [`${key}=${encodeURIComponent(value)}`]).join('&')

const Mark = ({ children }: { children: ComponentChildren }) => (
  <svg viewBox='0 0 60 60' aria-hidden='true'>{children}</svg>
)

type Target = { name: string, mark: ComponentChildren, address: (link: string, title: string | undefined, still: string | undefined) => string }

/*
 * youtube.com's targets after Embed, in its order, with the address each opens in a new tab, measured signed out on
 * 2026-11-10: the same nine in JP, US, KR, RU, GB and DE. What names YouTube is left out: Facebook's dialog/share
 * carries youtube.com's own app id (sharer.php needs none), X's via=YouTube, LinkedIn's source=Youtube and Messages'
 * source=yt. youtube.com leaves its start out of these links even with Start at checked; this keeps it in. Its Shorts
 * player's sheet has the same eight with no Embed before them, and gives Pinterest no image.
 */
const TARGETS: readonly Target[] = [
  {
    name: 'Messages',
    mark: (
      <>
        <circle cx='30' cy='30' r='29.5' fill='#fff' stroke='#e5e5e5' />
        <path d='M22 18h16a8 8 0 0 1 8 8v4a8 8 0 0 1-8 8h-9l-7 5v-5a8 8 0 0 1-8-8v-4a8 8 0 0 1 8-8z' fill='#578cff' />
      </>
    ),
    address: link => `https://messages.google.com/web/share?${query({ text: link })}`,
  },
  {
    name: 'WhatsApp',
    mark: (
      <>
        <circle cx='30' cy='30' r='30' fill='#25d366' />
        <path d='M30 17a13 13 0 0 0-11.2 19.6L17 43l6.6-1.7A13 13 0 1 0 30 17z' fill='none' stroke='#fff' strokeWidth='2.6' strokeLinejoin='round' />
        <path d='M25 24.5c0 6 4.5 10.5 10.5 10.5' fill='none' stroke='#fff' strokeWidth='3.4' strokeLinecap='round' />
      </>
    ),
    address: link => `https://wa.me/?${query({ text: link })}`,
  },
  {
    name: 'Facebook',
    mark: (
      <>
        <circle cx='30' cy='30' r='30' fill='#3b5998' />
        <path d='M32.6 47V31.6h5l.8-5.6h-5.8v-3.4c0-1.6.5-2.7 2.8-2.7h3.1v-5a40 40 0 0 0-4.5-.2c-4.5 0-7.4 2.7-7.4 7.6V26h-5v5.6h5V47z' fill='#fff' />
      </>
    ),
    address: link => `https://www.facebook.com/sharer/sharer.php?${query({ u: link })}`,
  },
  {
    name: 'X',
    mark: (
      <>
        <circle cx='30' cy='30' r='30' fill='#000' />
        <path d='M20 18h6.5l14 24H34z' fill='#fff' />
        <path d='M39.5 18 21 42M40 18 22 42' stroke='#fff' strokeWidth='1.6' />
      </>
    ),
    address: (link, title) => `https://twitter.com/intent/tweet?${query({ url: link, text: title })}`,
  },
  {
    name: 'Email',
    mark: (
      <>
        <circle cx='30' cy='30' r='30' fill='#888' />
        <rect x='17' y='20' width='26' height='19' rx='2' fill='#fff' />
        <path d='m18 22 12 9 12-9' fill='none' stroke='#888' strokeWidth='2' strokeLinejoin='round' />
      </>
    ),
    address: link => `mailto:?${query({ body: link })}`,
  },
  {
    name: 'Reddit',
    mark: (
      <>
        <circle cx='30' cy='30' r='30' fill='#ff4500' />
        <circle cx='19.5' cy='29' r='3.5' fill='#fff' />
        <circle cx='40.5' cy='29' r='3.5' fill='#fff' />
        <ellipse cx='30' cy='34' rx='13' ry='9' fill='#fff' />
        <path d='M30 25l2-7.5 5.5 1.5' fill='none' stroke='#fff' strokeWidth='1.8' strokeLinecap='round' strokeLinejoin='round' />
        <circle cx='39' cy='19' r='2.5' fill='#fff' />
        <circle cx='25.5' cy='32.5' r='2' fill='#ff4500' />
        <circle cx='34.5' cy='32.5' r='2' fill='#ff4500' />
        <path d='M25.5 37.5c2.8 2 6.2 2 9 0' fill='none' stroke='#ff4500' strokeWidth='1.6' strokeLinecap='round' />
      </>
    ),
    address: (link, title) => `https://reddit.com/submit?${query({ url: link, title })}`,
  },
  {
    name: 'Pinterest',
    mark: (
      <>
        <circle cx='30' cy='30' r='30' fill='#bd081c' />
        <path d='M26 46l4.6-19.5M28.8 35c1 1.4 2.6 2.1 4.4 2.1 4.6 0 7.8-3.7 7.8-8.8 0-4.8-3.9-8.3-9.8-8.3-6.6 0-10.7 4.5-10.7 9.4 0 2.3.9 4.1 2.4 4.9' fill='none' stroke='#fff' strokeWidth='3' strokeLinecap='round' strokeLinejoin='round' />
      </>
    ),
    address: (link, title, still) => `https://pinterest.com/pin/create/button/?${query({ url: link, description: title, is_video: 'true', media: still })}`,
  },
  {
    name: 'LinkedIn',
    mark: (
      <>
        <circle cx='30' cy='30' r='30' fill='#0077b5' />
        <rect x='19.5' y='26.5' width='5' height='15' rx='0.5' fill='#fff' />
        <circle cx='22' cy='20.5' r='2.9' fill='#fff' />
        <path d='M28.5 26.5h4.7v2.1c1-1.6 2.9-2.5 5.2-2.5 4 0 5.6 2.6 5.6 6.8v8.6h-5v-7.8c0-2-.6-3.2-2.4-3.2-2 0-3.1 1.4-3.1 3.6v7.4h-5z' fill='#fff' />
      </>
    ),
    address: (link, title) => `https://www.linkedin.com/shareArticle?${query({ url: link, title })}`,
  },
]

const SOCIAL_MARK = (
  <>
    <circle cx='30' cy='30' r='30' fill='#1b2432' />
    <rect x='18' y='18' width='14' height='14' rx='3.2' fill='#fff' />
    <rect x='27' y='27' width='14' height='14' rx='3.2' fill='none' stroke='#fff' strokeWidth='2.3' />
  </>
)

const MORE_MARK = (
  <>
    <circle cx='30' cy='30' r='30' fill='#f4f4f4' />
    <path d='M20 30h.01M30 30h.01M40 30h.01' fill='none' stroke='#606060' strokeWidth='4.4' strokeLinecap='round' />
  </>
)

const EMBED_MARK = (
  <>
    <circle cx='30' cy='30' r='30' fill='#f4f4f4' />
    <path d='M25 22l-8 8 8 8M35 22l8 8-8 8' fill='none' stroke='#606060' strokeWidth='2.4' strokeLinecap='round' strokeLinejoin='round' />
  </>
)

/** Opens Social's window to send the link to a friend. Browsers allow it only from the press itself. */
const sendOnSocial = (url: string, title: string | undefined) => {
  const share = (social: LiveActivitySocial) => social.share({ url, title })
  const social = loadedLiveActivitySocial()
  void (social ? share(social) : loadLiveActivitySocial().then(share)).then((answer) => {
    if (!answer.ok) showToast(answer.reason === 'blocked' ? 'Allow pop-ups to share on Social' : 'Could not open Social')
    else if (answer.sent) showToast('Sent on Social')
  }, () => showToast('Could not open Social'))
}

// a phone's or tablet's own share sheet; youtube.com offers none on a desktop, even where the browser has one
const hasDeviceSheet = () => typeof navigator.share === 'function' && matchMedia('(pointer: coarse)').matches

const initialDurationMs = (videoId: string, hasWatchPlayer: boolean, durationSeconds?: number): number => {
  if (durationSeconds !== undefined && Number.isFinite(durationSeconds) && durationSeconds > 0) {
    return Math.round(durationSeconds * 1000)
  }
  if (!hasWatchPlayer) return 0
  const videoEl = playerHost().querySelector('video')
  if (videoEl && Number.isFinite(videoEl.duration) && videoEl.duration > 0) {
    return Math.round(videoEl.duration * 1000)
  }
  return 0
}

/**
 * The share sheet for one video. `title` goes to the targets whose address carries one.
 *
 * The start-at offset is read ONCE, when the dialog opens, rather than tracked:
 * a checkbox that kept moving with playback would mean the link copied is not
 * the one the reader saw. A Short's sheet shares its /shorts/ link, with no
 * Embed and no Start at, as youtube.com's Shorts player's does. Non-live watch
 * videos also allow selecting and previewing a clip range (`start`/`end`).
 */
export const ShareDialog = (
  { videoId, title, list, short = false, isLive = false, durationSeconds, onClose }: {
    videoId: string
    title?: string
    list?: string
    short?: boolean
    isLive?: boolean
    durationSeconds?: number
    onClose: () => void
  },
) => {
  const player = usePlayerSession()
  const hasWatchPlayer = !short && player.videoId === videoId
  const [startAt] = useState(() => short ? undefined : playheadOf(videoId))
  const [useStart, setUseStart] = useState(false)
  const [embedChromeless, setEmbedChromeless] = useState(false)
  const [embedControls, setEmbedControls] = useState(true)
  const [embedAutoplay, setEmbedAutoplay] = useState(false)
  const [embedMute, setEmbedMute] = useState(false)
  const [embedLoop, setEmbedLoop] = useState(false)
  const [embedJsApi, setEmbedJsApi] = useState(false)
  const [view, setView] = useState<'share' | 'embed'>('share')
  const [deviceSheet] = useState(hasDeviceSheet)
  const [durationMs, setDurationMs] = useState(() => short || isLive ? 0 : initialDurationMs(videoId, hasWatchPlayer, durationSeconds))
  const [videoLive, setVideoLive] = useState(false)
  const initialClip = !short && !isLive && hasWatchPlayer ? player.clip : undefined
  const [clipEnabled, setClipEnabled] = useState(() => Boolean(initialClip))
  const [rangeMs, setRangeMs] = useState<{ startMs: number, endMs: number }>(() =>
    initialClip
      ? { startMs: Math.max(0, Math.round(initialClip.start * 1000)), endMs: Math.max(0, Math.round(initialClip.end * 1000)) }
      : { startMs: 0, endMs: 0 })
  const { startMs, endMs } = rangeMs
  const rangeEditedRef = useRef(false)
  const durationRef = useRef(0)

  useEffect(() => {
    void loadLiveActivitySocial().catch(() => {})
  }, [])

  useEffect(() => {
    rangeEditedRef.current = false
    durationRef.current = 0
  }, [videoId])

  useEffect(() => {
    if (short || isLive) {
      durationRef.current = 0
      setDurationMs(0)
      setVideoLive(false)
      return
    }
    const syncDuration = () => {
      const videoEl = hasWatchPlayer ? playerHost().querySelector('video') : null
      if (videoEl && videoEl.readyState >= 1 && !Number.isFinite(videoEl.duration)) {
        durationRef.current = 0
        setVideoLive(true)
        setDurationMs(0)
        return
      }
      setVideoLive(false)
      const propMs = durationSeconds !== undefined && Number.isFinite(durationSeconds) && durationSeconds > 0
        ? Math.round(durationSeconds * 1000)
        : 0
      const liveMs = videoEl && Number.isFinite(videoEl.duration) && videoEl.duration > 0
        ? Math.round(videoEl.duration * 1000)
        : 0
      const nextMs = liveMs > 0 ? liveMs : propMs
      if (nextMs <= 0 || nextMs === durationRef.current) return
      durationRef.current = nextMs
      setDurationMs(nextMs)
      if (rangeEditedRef.current) {
        setRangeMs(prev => clampTrimRange(prev.startMs, prev.endMs, nextMs, MIN_CLIP_MS))
        return
      }
      const seededClip = hasWatchPlayer ? player.clip : undefined
      const clampedFromClip = seededClip ? clampClipRange(seededClip, nextMs / 1000) : undefined
      if (clampedFromClip) {
        setRangeMs(clampTrimRange(
          Math.round(clampedFromClip.start * 1000),
          Math.round(clampedFromClip.end * 1000),
          nextMs,
          MIN_CLIP_MS,
        ))
      } else {
        setRangeMs({ startMs: 0, endMs: nextMs })
      }
    }
    syncDuration()
    if (!hasWatchPlayer) return
    const videoEl = playerHost().querySelector('video')
    if (!videoEl) return
    videoEl.addEventListener('loadedmetadata', syncDuration)
    videoEl.addEventListener('durationchange', syncDuration)
    return () => {
      videoEl.removeEventListener('loadedmetadata', syncDuration)
      videoEl.removeEventListener('durationchange', syncDuration)
    }
  }, [videoId, short, isLive, hasWatchPlayer, durationSeconds])

  const {
    playerTimeMs,
    previewing,
    restoreWatchState,
    restoreWatchStateRef,
    scrubPreview,
    togglePreview,
  } = useWatchClipPreview({ videoId, hasWatchPlayer, startMs, endMs })

  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const handleClose = useCallback(() => {
    restoreWatchStateRef.current()
    onCloseRef.current()
  }, [restoreWatchStateRef])

  // where the device's own sheet, which Back closes, used to open
  useBackCloses(deviceSheet, handleClose)

  const effectiveLive = isLive || videoLive
  const canClip = !short && !effectiveLive && durationMs >= 2_000
  const activeClip: ClipRange | undefined = canClip && clipEnabled && endMs > startMs
    ? trimRangeToClip({ startMs, endMs })
    : undefined

  const baseUrl = short
    ? shortsLink(FTUBE_SHARE_ORIGIN, videoId)
    : watchLink(FTUBE_SHARE_ORIGIN, videoId, { list, clip: activeClip })
  const timedUrl = !short && !activeClip && startAt !== undefined && startAt > 0
    ? watchLink(FTUBE_SHARE_ORIGIN, videoId, { list, t: startAt })
    : undefined
  const url = useStart && timedUrl ? timedUrl : baseUrl
  const youtubeUrl = short
    ? youtubeShortsLink(videoId)
    : youtubeWatchLink(videoId, { list, t: useStart && !activeClip ? startAt : undefined })
  const still = short ? undefined : `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/maxresdefault.jpg`

  const openDeviceSheet = () => {
    void navigator.share({ url }).then(handleClose, (error: unknown) => {
      if (!(error instanceof DOMException && error.name === 'AbortError')) showToast('Could not open the share sheet')
    })
  }

  if (view === 'embed') {
    const startParam = activeClip
      ? Math.floor(activeClip.start)
      : (useStart && startAt !== undefined && startAt > 0 ? startAt : undefined)
    const endParam = activeClip
      ? Math.max(Math.floor(activeClip.start) + 1, Math.round(activeClip.end))
      : undefined
    const embed = embedCode({
      origin: location.origin,
      videoId,
      title,
      list,
      width: 560,
      height: 315,
      start: startParam,
      end: endParam,
      chromeless: embedChromeless,
      controls: embedChromeless ? false : embedControls,
      autoplay: embedAutoplay,
      mute: embedMute,
      loop: embedLoop,
      enableJsApi: embedJsApi,
    })
    return (
      <Dialog key='embed' title='Embed Video' onClose={handleClose}>
        <div css={style}>
          <textarea className='embed' readOnly value={embed} aria-label='Embed code' onFocus={(event: TargetedFocusEvent<HTMLTextAreaElement>) => event.currentTarget.select()} />
          <div className='embed-options'>
            <label className='embed-option'>
              <input
                type='checkbox'
                checked={embedChromeless}
                onChange={() => setEmbedChromeless(value => !value)}
              />
              Hide all player UI (chromeless)
            </label>
            <label className={embedChromeless ? 'embed-option disabled' : 'embed-option'}>
              <input
                type='checkbox'
                checked={embedChromeless ? false : embedControls}
                disabled={embedChromeless}
                onChange={() => setEmbedControls(value => !value)}
              />
              Show player controls
            </label>
            <label className='embed-option'>
              <input type='checkbox' checked={embedAutoplay} onChange={() => setEmbedAutoplay(value => !value)} />
              Autoplay
            </label>
            <label className='embed-option'>
              <input type='checkbox' checked={embedMute} onChange={() => setEmbedMute(value => !value)} />
              Mute
            </label>
            <label className='embed-option'>
              <input type='checkbox' checked={embedLoop} onChange={() => setEmbedLoop(value => !value)} />
              Loop
            </label>
            <label className='embed-option'>
              <input type='checkbox' checked={embedJsApi} onChange={() => setEmbedJsApi(value => !value)} />
              Enable JS API
            </label>
            {!(canClip && clipEnabled) && startAt !== undefined && startAt > 0
              ? (
                <label className='embed-option'>
                  <input type='checkbox' checked={useStart} onChange={() => setUseStart(value => !value)} />
                  Start at {formatDuration(startAt) ?? '0:00'}
                </label>
              )
              : undefined}
          </div>
          <div className='embed-actions'>
            <button type='button' className='copy' onClick={(event: TargetedMouseEvent<HTMLButtonElement>) => copy(embed, event.currentTarget.ownerDocument.defaultView ?? window)}>Copy</button>
          </div>
        </div>
      </Dialog>
    )
  }

  const copyButtonLabel = activeClip ? 'Copy clip link' : 'Copy link'

  return (
    <Dialog key='share' title='Share' onClose={handleClose}>
      <div css={style}>
        {timedUrl
          ? (
            <div className='quick-copy-row'>
              <button
                type='button'
                className='copy'
                onClick={(event: TargetedMouseEvent<HTMLButtonElement>) => copy(baseUrl, event.currentTarget.ownerDocument.defaultView ?? window)}
              >
                {copyButtonLabel}
              </button>
              <button
                type='button'
                className='copy secondary'
                title={`Copy link starting at ${formatDuration(startAt) ?? '0:00'}`}
                onClick={(event: TargetedMouseEvent<HTMLButtonElement>) => copy(timedUrl, event.currentTarget.ownerDocument.defaultView ?? window)}
              >
                Copy at current time
              </button>
            </div>
          )
          : undefined}
        <div className='link-row'>
          <input className='link' readOnly value={url} aria-label='Share link' onFocus={(event: TargetedFocusEvent<HTMLInputElement>) => event.currentTarget.select()} />
          {!timedUrl
            ? (
              <button
                type='button'
                className='copy'
                onClick={(event: TargetedMouseEvent<HTMLButtonElement>) => copy(url, event.currentTarget.ownerDocument.defaultView ?? window)}
              >
                {copyButtonLabel}
              </button>
            )
            : undefined}
        </div>
        {timedUrl
          ? (
            <label className='start-at'>
              <input type='checkbox' checked={useStart} onChange={() => setUseStart(value => !value)} />
              Start at {formatDuration(startAt) ?? '0:00'}
            </label>
          )
          : undefined}
        <div className='youtube-row'>
          <a className='youtube-link' href={youtubeUrl} target='_blank' rel='noopener noreferrer'>Open on YouTube</a>
          <button
            type='button'
            className='copy secondary youtube-copy'
            onClick={(event: TargetedMouseEvent<HTMLButtonElement>) => copy(youtubeUrl, event.currentTarget.ownerDocument.defaultView ?? window)}
          >
            Copy YouTube link
          </button>
        </div>
        {canClip
          ? (
            <ClipRangeEditor
              videoId={videoId}
              idPrefix='share'
              toggleLabel='Share mode'
              offLabel='Link'
              onLabel='Clip'
              onIcon={<Scissors size={14} strokeWidth={1.75} />}
              enabled={clipEnabled}
              onToggleEnabled={(nextEnabled: boolean) => {
                if (!nextEnabled) {
                  restoreWatchState()
                  setClipEnabled(false)
                  return
                }
                setClipEnabled(true)
              }}
              durationMs={durationMs}
              startMs={startMs}
              endMs={endMs}
              hasWatchPlayer={hasWatchPlayer}
              thumbnail={still}
              storyboards={hasWatchPlayer ? player.storyboards : undefined}
              playerTimeMs={playerTimeMs}
              previewing={previewing}
              onChangeRange={(nextStart: number, nextEnd: number, scrubTargetMs?: number) => {
                rangeEditedRef.current = true
                setRangeMs({ startMs: nextStart, endMs: nextEnd })
                if (scrubTargetMs !== undefined) scrubPreview(scrubTargetMs)
              }}
              onTogglePreview={() => togglePreview(startMs)}
            />
          )
          : undefined}
        <div className='targets'>
          <Rail label='share targets' count={TARGETS.length + 1 + (deviceSheet ? 1 : 0) + (short ? 0 : 1)}>
            <button type='button' className='target' onClick={() => sendOnSocial(url, title)}>
              <Mark>{SOCIAL_MARK}</Mark>
              Social
            </button>
            {deviceSheet
              ? (
                <button type='button' className='target' onClick={openDeviceSheet}>
                  <Mark>{MORE_MARK}</Mark>
                  More
                </button>
              )
              : undefined}
            {short
              ? undefined
              : (
                <button
                  type='button'
                  className='target'
                  onClick={() => {
                    restoreWatchState()
                    setView('embed')
                  }}
                >
                  <Mark>{EMBED_MARK}</Mark>
                  Embed
                </button>
              )}
            {TARGETS.map(target => (
              <a key={target.name} className='target' href={target.address(url, title, still)} target='_blank' rel='noopener noreferrer'>
                <Mark>{target.mark}</Mark>
                {target.name}
              </a>
            ))}
          </Rail>
        </div>
      </div>
    </Dialog>
  )
}

export default ShareDialog
