import type {
  ClassifiedChatMessage,
  OverScreenSettings,
} from './over-screen-messages'
import type { ChatRow, OverlayChatEvent } from './use-live-chat-session'

import { css, keyframes } from '@emotion/react'
import { createPortal } from 'preact/compat'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'

import { getFullscreenElement, subscribeFullscreen } from '../player/fullscreen'
import {
  clampContainedOverlayPosition,
  classifyChatMessage,
  OVERLAY_FONT_STACKS,
  resolveOverlayAnimation,
  shouldAcceptOverlayMessage,
} from './over-screen-messages'

const scrollAcross = keyframes`
  0% {
    opacity: 0;
    transform: translate3d(100vw, 0, 0);
  }
  8% {
    opacity: 1;
  }
  92% {
    opacity: 1;
  }
  100% {
    opacity: 0;
    transform: translate3d(-110%, 0, 0);
  }
`

const scrollContained = keyframes`
  0% {
    opacity: 0;
    transform: translate3d(100cqi, 0, 0);
  }
  8% {
    opacity: 1;
  }
  92% {
    opacity: 1;
  }
  100% {
    opacity: 0;
    transform: translate3d(-110%, 0, 0);
  }
`

const shakeIn = keyframes`
  0% { opacity: 0; transform: scale(0.85) translate3d(0, 0, 0); }
  12% { opacity: 1; transform: scale(1.04) translate3d(-6px, -2px, 0); }
  22% { transform: scale(1.02) translate3d(6px, 2px, 0); }
  32% { transform: scale(1) translate3d(-4px, 1px, 0); }
  42% { transform: translate3d(4px, -1px, 0); }
  55% { transform: translate3d(0, 0, 0); opacity: 1; }
  85% { opacity: 1; }
  100% { opacity: 0; transform: translate3d(0, -10px, 0); }
`

const popIn = keyframes`
  0% { opacity: 0; transform: scale(0.45); }
  16% { opacity: 1; transform: scale(1.12); }
  28% { transform: scale(0.96); }
  38% { opacity: 1; transform: scale(1); }
  85% { opacity: 1; transform: scale(1); }
  100% { opacity: 0; transform: scale(0.92); }
`

const popInContained = keyframes`
  0% { opacity: 0; transform: scale(0.72); }
  16% { opacity: 1; transform: scale(1.03); }
  28% { transform: scale(0.98); }
  38% { opacity: 1; transform: scale(1); }
  85% { opacity: 1; transform: scale(1); }
  100% { opacity: 0; transform: scale(0.95); }
`

const bounceFloat = keyframes`
  0% { opacity: 0; transform: translate3d(0, 22px, 0) scale(0.8); }
  18% { opacity: 1; transform: translate3d(0, -14px, 0) scale(1.05); }
  36% { transform: translate3d(0, 5px, 0) scale(0.98); }
  54% { transform: translate3d(0, -8px, 0) scale(1.01); }
  72% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
  100% { opacity: 0; transform: translate3d(0, -18px, 0) scale(0.96); }
`

const bounceFloatContained = keyframes`
  0% { opacity: 0; transform: translate3d(0, 10px, 0) scale(0.88); }
  18% { opacity: 1; transform: translate3d(0, -8px, 0) scale(1.02); }
  36% { transform: translate3d(0, 3px, 0) scale(0.99); }
  54% { transform: translate3d(0, -4px, 0) scale(1.01); }
  72% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
  100% { opacity: 0; transform: translate3d(0, -8px, 0) scale(0.97); }
`

const softFade = keyframes`
  0% { opacity: 0; transform: translate3d(0, 6px, 0); }
  16% { opacity: 1; transform: translate3d(0, 0, 0); }
  82% { opacity: 1; transform: translate3d(0, 0, 0); }
  100% { opacity: 0; transform: translate3d(0, -6px, 0); }
`

const emojiBurst = keyframes`
  0% { opacity: 0; transform: scale(0.25) rotate(-10deg); }
  20% { opacity: 1; transform: scale(1.32) rotate(6deg); }
  38% { transform: scale(0.98) rotate(-3deg); }
  78% { opacity: 1; transform: scale(1.08) translate3d(0, -24px, 0); }
  100% { opacity: 0; transform: scale(1.45) translate3d(0, -56px, 0); }
`

const emojiShatter = keyframes`
  0% { opacity: 0; transform: scale(1.45) translate3d(0, 0, 0) rotate(0deg); }
  18% { opacity: 1; transform: scale(1.1) translate3d(-4px, -6px, 0) rotate(-6deg); }
  45% { opacity: 1; transform: scale(1.02) translate3d(8px, 8px, 0) rotate(7deg); }
  75% { opacity: 0.75; transform: scale(0.9) translate3d(-12px, 24px, 0) rotate(-14deg); }
  100% { opacity: 0; transform: scale(0.6) translate3d(18px, 46px, 0) rotate(22deg); }
`

const overlayCss = css`
  position: fixed;
  inset: 0;
  pointer-events: none;
  overflow: hidden;
  user-select: none;
  z-index: calc(var(--z-popup, 2200) - 10);

  .overlay-item {
    position: absolute;
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    max-width: min(72vw, 68rem);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    line-height: 1.25;
    animation-fill-mode: forwards;
    animation-timing-function: ease-out;
    will-change: transform, opacity;
  }

  .overlay-item.text-bubble {
    padding: 0.35em 0.7em;
    border-radius: 999px;
    border: 1px solid rgba(255, 255, 255, 0.16);
    background: rgba(15, 15, 15, 0.62);
    color: #ffffff;
    font-weight: 600;
    text-shadow: 0 1px 4px rgba(0, 0, 0, 0.85);
    box-shadow: 0 4px 18px rgba(0, 0, 0, 0.32);
  }

  .overlay-item.kind-caps {
    border-color: rgba(255, 202, 40, 0.55);
    color: #ffdf70;
    font-weight: 800;
    letter-spacing: 0.03em;
  }

  .overlay-item.kind-question {
    border-color: rgba(62, 166, 255, 0.58);
    color: #9dd4ff;
  }

  .overlay-item.kind-exclamation {
    border-color: rgba(255, 138, 101, 0.58);
    color: #ffb89e;
  }

  .overlay-item.emoji-only {
    gap: 0.35em;
    filter: drop-shadow(0 3px 10px rgba(0, 0, 0, 0.55));
  }

  .overlay-avatar {
    width: 1.15em;
    height: 1.15em;
    border-radius: 50%;
    object-fit: cover;
    flex-shrink: 0;
  }

  .overlay-avatar.fallback {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: rgba(255, 255, 255, 0.2);
    color: #ffffff;
    font-weight: 700;
  }

  .overlay-avatar.fallback > span {
    font-size: 0.68em;
    line-height: 1;
  }

  .overlay-author {
    font-size: 0.72em;
    font-weight: 700;
    color: rgba(255, 255, 255, 0.78);
  }

  .overlay-emoji-author {
    font-size: 0.45em;
    padding: 0.16em 0.5em;
    border-radius: 999px;
    border: 1px solid rgba(255, 255, 255, 0.16);
    background: rgba(15, 15, 15, 0.65);
    color: #ffffff;
  }

  .overlay-inline-emoji {
    width: 1.2em;
    height: 1.2em;
    vertical-align: -0.2em;
    object-fit: contain;
    margin: 0 0.08em;
  }

  .overlay-custom-emoji {
    width: 1.35em;
    height: 1.35em;
    object-fit: contain;
  }

  .overlay-item.anim-scroll {
    left: 0;
    animation-name: ${scrollAcross};
    animation-timing-function: linear;
  }

  .overlay-item.anim-shake {
    animation-name: ${shakeIn};
  }

  .overlay-item.anim-pop {
    animation-name: ${popIn};
  }

  .overlay-item.anim-bounce {
    animation-name: ${bounceFloat};
  }

  .overlay-item.anim-fade {
    animation-name: ${softFade};
  }

  .overlay-item.anim-burst {
    animation-name: ${emojiBurst};
  }

  .overlay-item.anim-shatter {
    animation-name: ${emojiShatter};
  }

  @media (max-width: 600px) {
    &:not([data-overlay-contained='true']) .overlay-item:not(.anim-scroll) {
      max-width: calc(100vw - 2.4rem);
      white-space: normal;
      overflow: visible;
      text-overflow: clip;
      overflow-wrap: anywhere;
      word-break: break-word;
    }

    &:not([data-overlay-contained='true']) .overlay-item.text-bubble:not(.anim-scroll) {
      display: block;
      border-radius: 1.4rem;
    }

    &:not([data-overlay-contained='true']) .overlay-item.text-bubble:not(.anim-scroll) .overlay-avatar {
      display: inline-block;
      vertical-align: -0.22em;
      margin-right: 0.4em;
    }

    &:not([data-overlay-contained='true']) .overlay-item.text-bubble:not(.anim-scroll) .overlay-avatar.fallback {
      display: inline-flex;
    }

    &:not([data-overlay-contained='true']) .overlay-item.text-bubble:not(.anim-scroll) .overlay-author {
      margin-right: 0.45em;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .overlay-item,
    .overlay-item.anim-scroll,
    .overlay-item.anim-shake,
    .overlay-item.anim-pop,
    .overlay-item.anim-bounce,
    .overlay-item.anim-fade,
    .overlay-item.anim-burst,
    .overlay-item.anim-shatter {
      animation-name: ${softFade};
      animation-timing-function: ease-out;
    }

    .overlay-item.anim-scroll {
      left: auto;
      right: 6vw;
    }
  }
`

const containedOverlayCss = css`
  position: absolute;
  inset: 0;
  container-type: inline-size;
  z-index: auto;

  .overlay-item {
    box-sizing: border-box;
    width: max-content;
    max-width: min(calc(100% - 2.4rem), 68rem);
    white-space: normal;
    overflow: visible;
    text-overflow: clip;
    overflow-wrap: anywhere;
    word-break: break-word;
    line-height: 1.22;
  }

  .overlay-item.text-bubble {
    display: block;
    border-radius: 1.4rem;
    padding: 0.3em 0.55em;
  }

  .overlay-item.text-bubble .overlay-avatar {
    display: inline-block;
    vertical-align: -0.22em;
    margin-right: 0.4em;
  }

  .overlay-item.text-bubble .overlay-avatar.fallback {
    display: inline-flex;
  }

  .overlay-item.text-bubble .overlay-author {
    margin-right: 0.45em;
  }

  .overlay-item.emoji-only {
    display: inline-flex;
    flex-wrap: wrap;
    justify-content: center;
  }

  .overlay-item.anim-scroll {
    animation-name: ${scrollContained};
  }

  .overlay-item.anim-pop {
    animation-name: ${popInContained};
  }

  .overlay-item.anim-bounce {
    animation-name: ${bounceFloatContained};
  }

  @container (max-width: 480px) {
    .overlay-item {
      max-width: calc(100% - 1.6rem);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .overlay-item.anim-scroll,
    .overlay-item.anim-pop,
    .overlay-item.anim-bounce {
      animation-name: ${softFade};
      animation-timing-function: ease-out;
    }

    .overlay-item.anim-scroll {
      left: auto;
      right: 1.2rem;
    }
  }
`

export { clampContainedOverlayPosition }

type ActiveOverlayItem = {
  key: number
  messageId: string
  authorId: string | undefined
  authorName: string | undefined
  authorAvatar: string | undefined
  text: string
  runs: ChatRow['runs']
  classified: ClassifiedChatMessage
  lanePct: number
  leftPct: number
  animation: ReturnType<typeof resolveOverlayAnimation>
  durationMs: number
  isPreview: boolean
}

const PREVIEW_AVATAR_SVG = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><circle cx="12" cy="12" r="10" fill="#3ea6ff"/></svg>',
)

const makePreviewRow = (id: string, text: string, authorId: string, authorName: string, handle: string): ChatRow => ({
  __typename: 'LiveChatMessage',
  id,
  kind: 'TEXT',
  text,
  runs: [{ __typename: 'LiveChatRun', text, url: null, videoId: null, startSeconds: null, browseId: null, emojiUrl: null, emojiLabel: null }],
  timestampText: null,
  isOwner: false,
  isModerator: false,
  isMember: false,
  badges: null,
  purchaseAmountText: null,
  headerBackgroundColor: null,
  bodyBackgroundColor: null,
  headerPrimaryText: null,
  headerSubtext: null,
  stickerUrl: null,
  stickerLabel: null,
  iconType: null,
  author: { __typename: 'Author', id: authorId, name: authorName, avatar: PREVIEW_AVATAR_SVG, handle },
})

const PREVIEW_SAMPLES: ChatRow[] = [
  makePreviewRow('preview-normal', 'Over-screen live chat preview', 'preview-1', 'Viewer', '@viewer'),
  makePreviewRow('preview-caps', 'HYPE IN CHAT', 'preview-2', 'Mod', '@mod'),
  makePreviewRow('preview-question', 'Wait is this live?', 'preview-3', 'Guest', '@guest'),
  makePreviewRow('preview-exclamation', 'What a stream!', 'preview-4', 'Fan', '@fan'),
  makePreviewRow('preview-emoji', '🎉🔥🚀', 'preview-5', 'Chat', '@chat'),
]

/** Portaled non-interactive overlay projecting live chat messages across the screen, or contained inside a player surface. */
export const OverScreenOverlay = (
  { settings, event, resetSeq, previewSeq, contained = false, paused = false, source }: {
    settings: OverScreenSettings
    event: OverlayChatEvent | undefined
    resetSeq: number
    previewSeq: number
    contained?: boolean
    paused?: boolean
    source?: string
  },
) => {
  const [items, setItems] = useState<ActiveOverlayItem[]>([])
  const [portalTarget, setPortalTarget] = useState<Element | null>(() =>
    contained || typeof document === 'undefined' ? null : (getFullscreenElement() ?? document.body),
  )
  const itemSeqRef = useRef(0)
  const laneIdxRef = useRef(0)
  const lastSpawnAtRef = useRef<number | undefined>(undefined)
  const lastEventSeqRef = useRef<number>(0)
  const lastPreviewSeqRef = useRef<number>(previewSeq)
  const timersRef = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map())
  const overlayRef = useRef<HTMLDivElement>(null)
  const itemElsRef = useRef<Map<number, HTMLDivElement>>(new Map())
  const settingsRef = useRef(settings)
  settingsRef.current = settings
  const pausedRef = useRef(paused)
  pausedRef.current = paused
  const prevEnabledRef = useRef(settings.enabled)
  const prevPausedRef = useRef(paused)

  const clearAll = () => {
    for (const timer of timersRef.current.values()) clearTimeout(timer)
    timersRef.current.clear()
    setItems([])
  }

  useEffect(() => {
    if (contained) return
    const syncPortal = () => {
      setPortalTarget(getFullscreenElement() ?? document.body)
    }
    syncPortal()
    return subscribeFullscreen(syncPortal)
  }, [contained])

  useEffect(() => clearAll, [])

  useEffect(() => {
    clearAll()
    lastSpawnAtRef.current = undefined
  }, [resetSeq])

  useEffect(() => {
    const turnedOff = prevEnabledRef.current && !settings.enabled
    const becamePaused = !prevPausedRef.current && paused
    prevEnabledRef.current = settings.enabled
    prevPausedRef.current = paused
    if (turnedOff || becamePaused) {
      clearAll()
      lastSpawnAtRef.current = undefined
    }
  }, [settings.enabled, paused])

  const spawnRows = (rows: readonly ChatRow[], ignoreSlowMode = false, preview = false) => {
    const activeSettings = settingsRef.current
    if (rows.length === 0) return
    if (!preview && (!activeSettings.enabled || pausedRef.current)) return

    const spawned: ActiveOverlayItem[] = []
    for (const row of rows) {
      const now = Date.now()
      if (!ignoreSlowMode && !shouldAcceptOverlayMessage(lastSpawnAtRef.current, now, activeSettings.slowModeMs)) {
        continue
      }
      if (!preview) lastSpawnAtRef.current = now
      const classified = classifyChatMessage(row.text, row.runs)
      const animation = resolveOverlayAnimation(classified.kind, activeSettings)
      const baseMs = classified.kind === 'emoji-only'
        ? 3_200
        : animation === 'scroll'
          ? 6_400
          : 4_000
      const durationMs = Math.max(900, Math.round(baseMs / activeSettings.speed))
      const slot = laneIdxRef.current++
      const lanePct = contained ? 10 + ((slot * 17) % 58) : 10 + ((slot * 17) % 72)
      const leftPct = 14 + ((slot * 23) % 58)
      const key = ++itemSeqRef.current
      spawned.push({
        key,
        messageId: row.id,
        authorId: row.author?.id,
        authorName: row.author?.name,
        authorAvatar: row.author?.avatar ?? undefined,
        text: row.text,
        runs: row.runs,
        classified,
        lanePct,
        leftPct,
        animation,
        durationMs,
        isPreview: preview,
      })

      const timer = setTimeout(() => {
        timersRef.current.delete(key)
        setItems((current) => current.filter((entry) => entry.key !== key))
      }, durationMs)
      timersRef.current.set(key, timer)
    }

    if (spawned.length === 0) return

    setItems((current) => {
      const retained = preview
        ? current.filter((entry) => {
            if (!entry.isPreview) return true
            const timer = timersRef.current.get(entry.key)
            if (timer !== undefined) {
              clearTimeout(timer)
              timersRef.current.delete(entry.key)
            }
            return false
          })
        : current
      const combined = [...retained, ...spawned]
      const excess = combined.length - activeSettings.maxOnScreen
      if (excess <= 0) return combined
      const evicted = combined.slice(0, excess)
      for (const dropped of evicted) {
        const timer = timersRef.current.get(dropped.key)
        if (timer !== undefined) {
          clearTimeout(timer)
          timersRef.current.delete(dropped.key)
        }
      }
      return combined.slice(excess)
    })
  }

  useEffect(() => {
    if (!event || event.seq === lastEventSeqRef.current) return
    lastEventSeqRef.current = event.seq

    if (event.removedIds.length > 0 || event.removedAuthorIds.length > 0) {
      const removedIds = new Set(event.removedIds)
      const removedAuthors = new Set(event.removedAuthorIds)
      setItems((current) =>
        current.filter((entry) => {
          const drop = removedIds.has(entry.messageId)
            || (entry.authorId !== undefined && removedAuthors.has(entry.authorId))
          if (drop) {
            const timer = timersRef.current.get(entry.key)
            if (timer !== undefined) {
              clearTimeout(timer)
              timersRef.current.delete(entry.key)
            }
          }
          return !drop
        }),
      )
    }

    if (settingsRef.current.enabled && !pausedRef.current && event.items.length > 0) {
      spawnRows(event.items)
    }
  }, [event])

  useEffect(() => {
    if (previewSeq === lastPreviewSeqRef.current) return
    lastPreviewSeqRef.current = previewSeq
    spawnRows(PREVIEW_SAMPLES.map((sample, index) => ({
      ...sample,
      id: `${sample.id}-${previewSeq}-${index}`,
    })), true, true)
  }, [previewSeq])

  const hasPreview = items.some((entry) => entry.isPreview)
  const overlayVisible = (settings.enabled || hasPreview) && (!paused || hasPreview)

  useLayoutEffect(() => {
    if (!overlayVisible || items.length === 0) return
    const overlay = overlayRef.current
    if (!overlay) return

    const positionAll = () => {
      const containerWidth = contained ? overlay.clientWidth : (overlay.clientWidth || window.innerWidth)
      const containerHeight = contained ? overlay.clientHeight : (overlay.clientHeight || window.innerHeight)
      if (containerWidth <= 0 || containerHeight <= 0) return
      for (const item of items) {
        const el = itemElsRef.current.get(item.key)
        if (!el) continue
        if (item.animation === 'scroll') {
          el.style.top = '12px'
          const { topPx } = clampContainedOverlayPosition({
            containerWidth,
            containerHeight,
            itemWidth: el.offsetWidth,
            itemHeight: el.offsetHeight,
            leftPct: item.leftPct,
            topPct: item.lanePct,
          })
          el.style.top = `${topPx}px`
          continue
        }
        el.style.left = '12px'
        el.style.top = '12px'
        const { leftPx, topPx } = clampContainedOverlayPosition({
          containerWidth,
          containerHeight,
          itemWidth: el.offsetWidth,
          itemHeight: el.offsetHeight,
          leftPct: item.leftPct,
          topPct: item.lanePct,
        })
        el.style.left = `${leftPx}px`
        el.style.top = `${topPx}px`
      }
    }

    positionAll()
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(positionAll) : undefined
    observer?.observe(overlay)
    if (!contained && typeof window !== 'undefined') {
      window.addEventListener('resize', positionAll, { passive: true })
    }
    return () => {
      observer?.disconnect()
      if (!contained && typeof window !== 'undefined') {
        window.removeEventListener('resize', positionAll)
      }
    }
  }, [contained, overlayVisible, items, settings.fontSizePx, settings.fontFamily, settings.showAvatar, settings.showAuthor, settings.emojiOnlyEnlarged])

  if (!overlayVisible || (!contained && !portalTarget)) return null

  const fontFamily = OVERLAY_FONT_STACKS[settings.fontFamily]

  const content = (
    <div
      ref={overlayRef}
      css={contained ? [overlayCss, containedOverlayCss] : overlayCss}
      aria-hidden='true'
      data-over-screen-overlay='true'
      data-overlay-contained={contained ? 'true' : undefined}
      data-overlay-source={source}
      data-text-animation={settings.textAnimation}
      data-emoji-animation={settings.emojiAnimation}
      data-font-family={settings.fontFamily}
      style={{ fontFamily, opacity: String(settings.opacity) }}
    >
      {items.map((item) => {
        const isEmojiOnly = item.classified.kind === 'emoji-only'
        const sizePx = isEmojiOnly && settings.emojiOnlyEnlarged
          ? Math.round(settings.fontSizePx * 1.5)
          : settings.fontSizePx
        const typeClass = settings.styleByType ? `kind-${item.classified.kind}` : ''
        const classes = [
          'overlay-item',
          isEmojiOnly ? 'emoji-only' : 'text-bubble',
          typeClass,
          `anim-${item.animation}`,
        ].filter(Boolean).join(' ')
        const positionStyle = item.animation === 'scroll'
          ? { top: `${item.lanePct}%` }
          : { top: '12px', left: '12px' }

        return (
          <div
            key={item.key}
            ref={(node: HTMLDivElement | null) => {
              if (node) itemElsRef.current.set(item.key, node)
              else itemElsRef.current.delete(item.key)
            }}
            className={classes}
            data-overlay-item={item.messageId}
            data-overlay-preview={item.isPreview ? 'true' : undefined}
            data-overlay-kind={item.classified.kind}
            data-overlay-animation={item.animation}
            style={{
              ...positionStyle,
              fontSize: `${sizePx}px`,
              animationDuration: `${item.durationMs}ms`,
            }}
          >
            {isEmojiOnly
              ? (
                <>
                  {source === 'party' && settings.showAuthor && item.authorName
                    ? <span className='overlay-author overlay-emoji-author'>{item.authorName}</span>
                    : undefined}
                  {item.classified.emojis.map((token, idx) =>
                    token.type === 'custom'
                      ? (
                        <img
                          key={`${item.key}-ce-${idx}`}
                          className='overlay-custom-emoji'
                          src={token.url}
                          alt={token.label}
                          referrerpolicy='no-referrer'
                        />
                      )
                      : <span key={`${item.key}-e-${idx}`}>{token.value}</span>,
                  )}
                </>
              )
              : (
                <>
                  {settings.showAvatar
                    ? item.authorAvatar
                      ? (
                        <img
                          className='overlay-avatar'
                          src={item.authorAvatar}
                          alt=''
                          referrerpolicy='no-referrer'
                          onError={() => {
                            setItems((current) =>
                              current.map((entry) => entry.key === item.key ? { ...entry, authorAvatar: undefined } : entry),
                            )
                          }}
                        />
                      )
                      : item.authorName?.trim()
                        ? (
                          <span className='overlay-avatar fallback' aria-hidden='true'>
                            <span>{item.authorName.trim().charAt(0).toUpperCase()}</span>
                          </span>
                        )
                        : undefined
                    : undefined}
                  {settings.showAuthor && item.authorName
                    ? <span className='overlay-author'>{item.authorName}</span>
                    : undefined}
                  <span>
                    {item.runs.length > 0
                      ? item.runs.map((run, idx) =>
                        run.emojiUrl
                          ? (
                            <img
                              key={`${item.key}-r-${idx}`}
                              className='overlay-inline-emoji'
                              src={run.emojiUrl}
                              alt={run.emojiLabel ?? run.text}
                              referrerpolicy='no-referrer'
                            />
                          )
                          : <span key={`${item.key}-t-${idx}`}>{run.text}</span>,
                      )
                      : item.text}
                  </span>
                </>
              )}
          </div>
        )
      })}
    </div>
  )

  return contained ? content : createPortal(content, portalTarget!)
}
