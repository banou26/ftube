import type {
  ClassifiedChatMessage,
  OverlayPlacedRect,
  OverScreenBroadcaster,
  OverScreenSettings,
} from './over-screen-messages'
import type { ChatRow, OverlayChatEvent } from './use-live-chat-session'

import { css, keyframes } from '@emotion/react'
import { createPortal } from 'preact/compat'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'

import { useReducedMotion } from '../player/ambient-glow'
import { getFullscreenElement, subscribeFullscreen } from '../player/fullscreen'
import {
  classifyChatMessage,
  clampContainedOverlayPosition,
  chooseOverlayPlacement,
  computeOverlayDisplayDurationMs,
  computeOverlayItemRect,
  isOverlayCommandTrigger,
  OVERLAY_FONT_STACKS,
  resolveOverlayAnimation,
  shouldAcceptOverlayMessage,
  shouldFilterOverlayMessage,
} from './over-screen-messages'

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

const reducedFade = keyframes`
  0% { opacity: 0; }
  16% { opacity: 1; }
  82% { opacity: 1; }
  100% { opacity: 0; }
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
  container-type: inline-size;
  z-index: calc(var(--z-popup, 2200) - 10);

  .overlay-item {
    position: absolute;
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    max-width: min(72cqi, 68rem);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    line-height: 1.25;
    animation-fill-mode: forwards;
    animation-timing-function: ease-out;
    will-change: transform, opacity;
  }

  .overlay-item[data-overlay-preview='true']:not(.anim-none) {
    animation-iteration-count: infinite;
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
    animation-name: ${scrollContained};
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

  .overlay-item.anim-none {
    animation-name: none;
    opacity: 1;
  }

  /* A message that stays in place wraps at every player width, so a long message stays readable. */
  &:not([data-overlay-contained='true']) .overlay-item:not(.anim-scroll) {
    max-width: min(calc(100cqi - 2.4rem), 68rem);
    white-space: normal;
    overflow: visible;
    text-overflow: clip;
    overflow-wrap: anywhere;
    word-break: break-word;
  }

  &:not([data-overlay-contained='true']) .overlay-item.text-bubble:not(.anim-scroll) {
    display: block;
    border-radius: 1em;
  }

  &:not([data-overlay-contained='true']) .overlay-item.emoji-only:not(.anim-scroll) {
    flex-wrap: wrap;
    justify-content: center;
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

  /* A scrolling message stays on one line and shows all of it as it crosses the player. */
  &:not([data-overlay-contained='true']) .overlay-item.anim-scroll {
    max-width: none;
    overflow: visible;
    text-overflow: clip;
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
      animation-name: ${reducedFade};
      animation-timing-function: ease-out;
    }

    .overlay-item[data-overlay-preview='true'] {
      animation-name: none;
      opacity: 1;
    }
  }
`

const containedOverlayCss = css`
  position: absolute;
  inset: 0;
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
    .overlay-item.anim-pop,
    .overlay-item.anim-bounce {
      animation-name: ${reducedFade};
      animation-timing-function: ease-out;
    }

    .overlay-item[data-overlay-preview='true'] {
      animation-name: none;
      opacity: 1;
    }
  }
`

export { clampContainedOverlayPosition }

type ActiveOverlayItem = {
  key: number
  messageId: string
  authorId: string | undefined
  authorName: string | undefined
  authorHandle: string | undefined
  authorAvatar: string | undefined
  isOwner: boolean
  isModerator: boolean
  text: string
  runs: ChatRow['runs']
  classified: ClassifiedChatMessage
  sampleIndex: number
  animation: ReturnType<typeof resolveOverlayAnimation>
  durationMs: number
  isPreview: boolean
  /** The last viewer !command time, the spawn time and the chat's names then, so a later filter change judges the message as it arrived. */
  commandAtMs?: number
  spawnedAtMs?: number
  mentionNames?: readonly string[]
  /** The interval slot before this one took it, given back when the message is skipped for room. */
  previousSpawnAtMs?: number
}

type StageRect = {
  left: number
  top: number
  width: number
  height: number
}

const PREVIEW_AVATAR_SVG = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><circle cx="12" cy="12" r="10" fill="#3ea6ff"/></svg>',
)

const makePreviewRow = (
  id: string,
  text: string,
  authorId: string,
  authorName: string,
  handle: string,
  extra?: Partial<Pick<ChatRow, 'isModerator'>>,
): ChatRow => ({
  __typename: 'LiveChatMessage',
  id,
  kind: 'TEXT',
  text,
  runs: [{ __typename: 'LiveChatRun', text, url: null, videoId: null, startSeconds: null, browseId: null, emojiUrl: null, emojiLabel: null }],
  timestampText: null,
  isOwner: false,
  isModerator: extra?.isModerator ?? false,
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

const PARTY_PREVIEW_SAMPLES: ChatRow[] = [
  makePreviewRow('preview-normal', 'Over-screen live chat preview', 'preview-1', 'Viewer', '@viewer'),
  makePreviewRow('preview-caps', 'HYPE IN CHAT', 'preview-2', 'Mod', '@mod'),
  makePreviewRow('preview-question', 'Wait is this live?', 'preview-3', 'Guest', '@guest'),
  makePreviewRow('preview-exclamation', 'What a stream!', 'preview-4', 'Fan', '@fan'),
  makePreviewRow('preview-emoji', '🎉🔥🚀', 'preview-5', 'Chat', '@chat'),
]

const LIVE_CHAT_PREVIEW_SAMPLES: ChatRow[] = [
  makePreviewRow('preview-short', 'that was clean', 'preview-1', 'mossyfern', '@mossyfern'),
  makePreviewRow(
    'preview-long',
    'wait does this route change if you collect the key first? I want to see what happens on the next attempt',
    'preview-2',
    'pixelranger',
    '@pixelranger',
  ),
  makePreviewRow('preview-caps', 'HYPE IN CHAT', 'preview-3', 'Mod', '@mod'),
  makePreviewRow('preview-question', 'Wait is this live?', 'preview-4', 'Guest', '@guest'),
  makePreviewRow('preview-exclamation', 'What a stream!', 'preview-5', 'Fan', '@fan'),
  makePreviewRow('preview-mention', '@mossyfern nice catch on that shortcut', 'preview-6', 'Viewer', '@viewer'),
  makePreviewRow('preview-bot', 'Stream Title: Gaming', 'preview-7', 'Nightbot', '@nightbot', { isModerator: true }),
  makePreviewRow('preview-emoji', '🔥👏🚀', 'preview-8', 'lunarloop', '@lunarloop'),
]

// More than any zone holds (12 rows of at most 3 columns), so a newcomer past it is skipped before it renders.
const MAX_LIVE_ITEMS = 40

const isCaptionWithinStage = (
  captionWindow: Element | undefined,
  stageTop: number,
  stageBottom: number,
): Element | undefined => {
  if (!captionWindow) return undefined
  const capRect = captionWindow.getBoundingClientRect()
  if (capRect.height <= 0) return undefined
  if (capRect.top < stageTop - 4 || capRect.bottom > stageBottom + 4) return undefined
  return captionWindow
}

const findAnchoredPlayerRect = (): { stageRect?: StageRect, captionWindow?: Element, surface?: HTMLElement } => {
  if (typeof document === 'undefined') return {}
  const fs = getFullscreenElement()
  if (fs) {
    return { captionWindow: fs.querySelector('[data-caption-window]') ?? undefined }
  }
  const surfaces = document.querySelectorAll<HTMLElement>('[data-player-surface]')
  let bestRect: StageRect | undefined
  let bestSurface: HTMLElement | undefined
  for (const surface of surfaces) {
    if (surface.closest('[data-miniplayer-corners], .dock-slot')) continue
    const raw = surface.getBoundingClientRect()
    const left = Math.max(0, raw.left)
    const top = Math.max(0, raw.top)
    const right = Math.min(window.innerWidth, raw.right)
    const bottom = Math.min(window.innerHeight, raw.bottom)
    const width = right - left
    const height = bottom - top
    if (width >= 200 && height >= 120) {
      bestRect = {
        left: Math.round(left),
        top: Math.round(top),
        width: Math.round(width),
        height: Math.round(height),
      }
      bestSurface = surface
      break
    }
  }
  return {
    stageRect: bestRect,
    captionWindow: bestSurface?.querySelector('[data-caption-window]') ?? undefined,
    surface: bestSurface,
  }
}

const sameStageRect = (a: StageRect | undefined, b: StageRect | undefined): boolean =>
  a === b || Boolean(a && b && a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height)

const buildItemFromRow = (
  row: ChatRow,
  settings: OverScreenSettings,
  key: number,
  sampleIndex: number,
  isPreview: boolean,
): ActiveOverlayItem => {
  const classified = classifyChatMessage(row.text, row.runs)
  const animation = resolveOverlayAnimation(classified.kind, settings)
  const durationMs = computeOverlayDisplayDurationMs(row.text, row.runs, classified, animation, settings)
  return {
    key,
    messageId: row.id,
    authorId: row.author?.id,
    authorName: row.author?.name,
    authorHandle: row.author?.handle ?? undefined,
    authorAvatar: row.author?.avatar ?? undefined,
    isOwner: row.isOwner === true,
    isModerator: row.isModerator === true,
    text: row.text,
    runs: row.runs,
    classified,
    sampleIndex,
    animation,
    durationMs,
    isPreview,
  }
}

/**
 * Portaled non-interactive overlay projecting live chat messages across the player stage/screen, or contained inside a player surface.
 * Each message shows for its whole display time and never over another: a newcomer with no free spot is skipped, and one
 * that loses its spot to a smaller player waits hidden for room.
 */
export const OverScreenOverlay = (
  {
    settings,
    event,
    resetSeq,
    previewActive = false,
    contained = false,
    paused = false,
    anchorToPlayer = false,
    broadcaster,
    mentionNames,
    source,
  }: {
    settings: OverScreenSettings
    event: OverlayChatEvent | undefined
    resetSeq: number
    previewActive?: boolean
    contained?: boolean
    paused?: boolean
    anchorToPlayer?: boolean
    broadcaster?: OverScreenBroadcaster
    mentionNames?: readonly string[]
    source?: string
  },
) => {
  const [liveItems, setLiveItems] = useState<ActiveOverlayItem[]>([])
  const [stageRect, setStageRect] = useState<StageRect | undefined>(undefined)
  const [portalTarget, setPortalTarget] = useState<Element | null>(() =>
    contained || typeof document === 'undefined' ? null : (getFullscreenElement() ?? document.body),
  )
  const itemSeqRef = useRef(0)
  const liveItemsRef = useRef<ActiveOverlayItem[]>([])
  const lastSpawnAtRef = useRef<number | undefined>(undefined)
  const lastCommandAtRef = useRef<number | undefined>(undefined)
  const lastEventSeqRef = useRef<number>(0)
  const timersRef = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map())
  const overlayRef = useRef<HTMLDivElement>(null)
  const itemElsRef = useRef<Map<number, HTMLDivElement>>(new Map())
  const placedRef = useRef<Map<number, OverlayPlacedRect>>(new Map())
  const shownRef = useRef<Set<number>>(new Set())
  const placedLayoutRef = useRef('')
  const stableBroadcaster = useMemo<OverScreenBroadcaster | undefined>(
    () => (broadcaster?.id || broadcaster?.name || broadcaster?.handle
      ? { id: broadcaster.id, name: broadcaster.name, handle: broadcaster.handle }
      : undefined),
    [broadcaster?.id, broadcaster?.name, broadcaster?.handle],
  )
  const settingsRef = useRef(settings)
  settingsRef.current = settings
  const pausedRef = useRef(paused)
  pausedRef.current = paused
  const broadcasterRef = useRef(stableBroadcaster)
  broadcasterRef.current = stableBroadcaster
  const mentionNamesRef = useRef(mentionNames)
  mentionNamesRef.current = mentionNames
  const sourceRef = useRef(source)
  sourceRef.current = source
  const prevEnabledRef = useRef(settings.enabled)
  const prevPausedRef = useRef(paused)
  // Under reduced motion a scrolling message does not cross the player: it fades in place, aligned like the others.
  const reducedMotion = useReducedMotion()
  const layoutAnimationFor = (animation: ActiveOverlayItem['animation']) =>
    reducedMotion && animation === 'scroll' ? 'fade' : animation

  const setTrackedLiveItems = (updater: (current: ActiveOverlayItem[]) => ActiveOverlayItem[]) => {
    const next = updater(liveItemsRef.current)
    liveItemsRef.current = next
    setLiveItems(next)
  }

  const clearLiveItems = () => {
    for (const timer of timersRef.current.values()) clearTimeout(timer)
    timersRef.current.clear()
    liveItemsRef.current = []
    setLiveItems([])
  }

  const removeLiveItems = (drop: (entry: ActiveOverlayItem) => boolean) => {
    setTrackedLiveItems((current) => current.filter((entry) => {
      if (!drop(entry)) return true
      clearTimeout(timersRef.current.get(entry.key))
      timersRef.current.delete(entry.key)
      return false
    }))
  }

  useEffect(() => {
    if (contained) return
    const syncPortal = () => {
      setPortalTarget(getFullscreenElement() ?? document.body)
    }
    syncPortal()
    return subscribeFullscreen(syncPortal)
  }, [contained])

  useEffect(() => clearLiveItems, [])

  useEffect(() => {
    clearLiveItems()
    lastSpawnAtRef.current = undefined
    lastCommandAtRef.current = undefined
  }, [resetSeq])

  useEffect(() => {
    const turnedOff = prevEnabledRef.current && !settings.enabled
    const becamePaused = !prevPausedRef.current && paused
    prevEnabledRef.current = settings.enabled
    prevPausedRef.current = paused
    if (turnedOff || becamePaused) {
      clearLiveItems()
      lastSpawnAtRef.current = undefined
    }
  }, [settings.enabled, paused])

  useEffect(() => {
    if (!event || event.seq === lastEventSeqRef.current) return
    lastEventSeqRef.current = event.seq

    if (event.removedIds.length > 0 || event.removedAuthorIds.length > 0) {
      const removedIds = new Set(event.removedIds)
      const removedAuthors = new Set(event.removedAuthorIds)
      removeLiveItems((entry) =>
        removedIds.has(entry.messageId) || (entry.authorId !== undefined && removedAuthors.has(entry.authorId)))
    }

    const activeSettings = settingsRef.current
    if (!activeSettings.enabled || pausedRef.current || event.items.length === 0) return

    const isLiveChat = sourceRef.current === 'live-chat'
    const applyFilters = isLiveChat || sourceRef.current === 'party'
    const spawned: ActiveOverlayItem[] = []
    for (const row of event.items) {
      const now = Date.now()
      if (isLiveChat && isOverlayCommandTrigger(row.text)) {
        lastCommandAtRef.current = now
      }
      if (applyFilters) {
        const filterResult = shouldFilterOverlayMessage(row, activeSettings, {
          broadcaster: broadcasterRef.current,
          recentCommandAtMs: lastCommandAtRef.current,
          nowMs: now,
          enableLiveChatFilters: isLiveChat,
          mentionNames: mentionNamesRef.current,
        })
        if (!filterResult.accepted) continue
      }
      if (liveItemsRef.current.length + spawned.length >= MAX_LIVE_ITEMS) continue
      // Decided before the message is measured: with slow mode on, one later dropped for room still holds the slot for
      // the rest of its own poll.
      if (!shouldAcceptOverlayMessage(lastSpawnAtRef.current, now, activeSettings.slowModeMs)) {
        continue
      }
      const previousSpawnAtMs = lastSpawnAtRef.current
      lastSpawnAtRef.current = now
      const key = ++itemSeqRef.current
      const item = {
        ...buildItemFromRow(row, activeSettings, key, 0, false),
        commandAtMs: lastCommandAtRef.current,
        spawnedAtMs: now,
        previousSpawnAtMs,
        mentionNames: mentionNamesRef.current,
      }
      spawned.push(item)
      timersRef.current.set(key, setTimeout(() => removeLiveItems((entry) => entry.key === key), item.durationMs))
    }

    if (spawned.length > 0) setTrackedLiveItems((current) => [...current, ...spawned])
  }, [event])

  const livePreviewItems = useMemo(() => {
    if (!previewActive) return []
    const samples = source === 'party' ? PARTY_PREVIEW_SAMPLES : LIVE_CHAT_PREVIEW_SAMPLES
    const isLiveChat = source === 'live-chat'
    const applyFilters = isLiveChat || source === 'party'
    return samples.flatMap((sample, index) => {
      // The samples play a chat where a viewer has just sent a command, so the bot sample answers it.
      if (applyFilters && !shouldFilterOverlayMessage(sample, settings, {
        broadcaster: stableBroadcaster,
        enableLiveChatFilters: isLiveChat,
        recentCommandAtMs: 0,
        nowMs: 0,
        mentionNames: mentionNamesRef.current,
      }).accepted) {
        return []
      }
      return [buildItemFromRow(sample, settings, -(index + 1), index, true)]
    })
  }, [
    previewActive,
    source,
    stableBroadcaster,
    settings,
  ])

  const activeLiveItems = useMemo(() => {
    const isLiveChat = source === 'live-chat'
    const applyFilters = isLiveChat || source === 'party'
    return liveItems
      .filter((entry) =>
        !applyFilters || shouldFilterOverlayMessage(
          {
            kind: 'TEXT',
            isOwner: entry.isOwner,
            isModerator: entry.isModerator,
            text: entry.text,
            runs: entry.runs,
            author: entry.authorName || entry.authorHandle
              ? { name: entry.authorName, handle: entry.authorHandle }
              : undefined,
          },
          settings,
          {
            broadcaster: stableBroadcaster,
            enableLiveChatFilters: isLiveChat,
            recentCommandAtMs: entry.commandAtMs,
            nowMs: entry.spawnedAtMs,
            mentionNames: entry.mentionNames,
          },
        ).accepted,
      )
      .map((entry) => {
        const animation = resolveOverlayAnimation(entry.classified.kind, settings)
        // Preserve the original durationMs aligned with each spawned item's removal timer.
        return animation === entry.animation ? entry : { ...entry, animation }
      })
  }, [liveItems, settings, stableBroadcaster, source])

  const items = useMemo(
    () => (settings.enabled && !paused ? [...activeLiveItems, ...livePreviewItems] : livePreviewItems),
    [settings.enabled, paused, activeLiveItems, livePreviewItems],
  )

  const overlayVisible = (settings.enabled || previewActive) && (!paused || previewActive)

  useLayoutEffect(() => {
    if (!overlayVisible || contained || !anchorToPlayer) {
      setStageRect((prev) => (prev === undefined ? prev : undefined))
      return
    }
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => measureStage()) : undefined
    let observedSurface: HTMLElement | undefined
    let mutationObserver: MutationObserver | undefined
    let parentObserver: MutationObserver | undefined

    const watchForSurface = () => {
      if (mutationObserver || typeof MutationObserver === 'undefined' || !document.body) return
      mutationObserver = new MutationObserver((records) => {
        for (const record of records) {
          const targetEl = record.target instanceof Element ? record.target : record.target.parentElement
          if (targetEl?.closest('.live-chat, [data-over-screen-overlay="true"]')) continue
          for (const node of record.addedNodes) {
            if (!(node instanceof Element)) continue
            if (node.matches('[data-player-surface]') || node.querySelector('[data-player-surface]')) {
              measureStage()
              return
            }
          }
        }
      })
      mutationObserver.observe(document.body, { childList: true, subtree: true })
    }

    const measureStage = () => {
      if (observedSurface && !observedSurface.isConnected) {
        observer?.disconnect()
        parentObserver?.disconnect()
        parentObserver = undefined
        observedSurface = undefined
      }
      const { stageRect: next, surface } = findAnchoredPlayerRect()
      if (surface && surface !== observedSurface) {
        observer?.disconnect()
        observer?.observe(surface)
        parentObserver?.disconnect()
        parentObserver = undefined
        if (typeof MutationObserver !== 'undefined' && surface.parentElement) {
          parentObserver = new MutationObserver(measureStage)
          parentObserver.observe(surface.parentElement, { childList: true })
        }
        observedSurface = surface
        mutationObserver?.disconnect()
        mutationObserver = undefined
      } else if (!observedSurface) {
        watchForSurface()
      }
      setStageRect((prev) => (sameStageRect(prev, next) ? prev : next))
    }

    measureStage()
    window.addEventListener('scroll', measureStage, { capture: true, passive: true })
    window.addEventListener('resize', measureStage, { passive: true })
    return () => {
      observer?.disconnect()
      mutationObserver?.disconnect()
      parentObserver?.disconnect()
      window.removeEventListener('scroll', measureStage, { capture: true })
      window.removeEventListener('resize', measureStage)
    }
  }, [overlayVisible, contained, anchorToPlayer, portalTarget])

  useLayoutEffect(() => {
    if (!overlayVisible || items.length === 0) return
    const overlay = overlayRef.current
    if (!overlay) return

    const positionAll = () => {
      const containerWidth = contained
        ? overlay.clientWidth
        : (stageRect?.width ?? (overlay.clientWidth || window.innerWidth))
      const containerHeight = contained
        ? overlay.clientHeight
        : (stageRect?.height ?? (overlay.clientHeight || window.innerHeight))
      if (containerWidth <= 0 || containerHeight <= 0) return

      const overlayBox = overlay.getBoundingClientRect()
      const stageTop = stageRect ? stageRect.top : overlayBox.top
      const stageBottom = stageRect ? stageRect.top + stageRect.height : overlayBox.bottom
      const reservedFloor = Math.min(144, Math.max(88, Math.round(containerHeight * 0.24)))
      let subtitleClearancePx = 0
      if (settings.verticalPosition === 'bottom' && settings.keepClearOfSubtitles) {
        subtitleClearancePx = reservedFloor
        const rawCaption = contained
          ? (overlay.closest('[data-player-surface]')?.querySelector('[data-caption-window]') ?? undefined)
          : findAnchoredPlayerRect().captionWindow
        const captionWindow = isCaptionWithinStage(rawCaption, stageTop, stageBottom)
        if (captionWindow) {
          const capRect = captionWindow.getBoundingClientRect()
          const needed = Math.ceil(stageBottom - capRect.top + 12)
          if (needed > subtitleClearancePx) subtitleClearancePx = Math.min(needed, Math.round(containerHeight * 0.55))
        }
      }

      // Placed messages stay put; only a change to what sizes or places them places them all again.
      const signature = [
        containerWidth,
        containerHeight,
        subtitleClearancePx,
        reducedMotion,
        settings.fontFamily,
        settings.fontSizePx,
        settings.showAvatar,
        settings.showAuthor,
        settings.emojiOnlyEnlarged,
        settings.styleByType,
        settings.textAnimation,
        settings.emojiAnimation,
        settings.capsAnimation,
        settings.questionAnimation,
        settings.exclamationAnimation,
        settings.verticalPosition,
        settings.horizontalAlign,
        settings.keepClearOfSubtitles,
      ].join('|')
      const placed = placedRef.current
      const shown = shownRef.current
      if (placedLayoutRef.current !== signature) {
        placed.clear()
        placedLayoutRef.current = signature
      }
      const itemKeys = new Set(items.map((item) => item.key))
      for (const key of placed.keys()) {
        if (!itemKeys.has(key)) placed.delete(key)
      }
      // A message a filter hides for a while is still one that was shown, so it waits for room when it comes back.
      const liveKeys = new Set(liveItemsRef.current.map((entry) => entry.key))
      for (const key of shown) {
        if (!itemKeys.has(key) && !liveKeys.has(key)) shown.delete(key)
      }

      // Reset and measure every new message first, then place them, so the layout is read once.
      const fresh = items.flatMap((item) => {
        const el = itemElsRef.current.get(item.key)
        if (!el) return []
        const known = placed.get(item.key)
        if (known) {
          el.style.left = `${known.leftPx}px`
          el.style.top = `${known.topPx}px`
          return []
        }
        const isScroll = layoutAnimationFor(item.animation) === 'scroll'
        el.style.left = isScroll ? '0px' : '12px'
        el.style.top = '12px'
        return [{ item, el, isScroll }]
      }).map((entry) => ({ ...entry, width: entry.el.offsetWidth, height: entry.el.offsetHeight }))

      const dropped: ActiveOverlayItem[] = []
      for (const { item, el, isScroll, width, height } of fresh) {
        const position = chooseOverlayPlacement(
          (laneIndex) => computeOverlayItemRect({
            containerWidth,
            containerHeight,
            itemWidth: width,
            itemHeight: height,
            laneIndex,
            verticalPosition: settings.verticalPosition,
            horizontalAlign: settings.horizontalAlign,
            keepClearOfSubtitles: settings.keepClearOfSubtitles,
            subtitleBottomClearancePx: subtitleClearancePx,
            isScroll,
          }),
          placed.values(),
        )
        // Nothing is drawn over another message: a newcomer with no free spot leaves before paint, while a message
        // already shown (the player got smaller) or a preview sample waits hidden for room.
        if (!position) {
          el.style.visibility = 'hidden'
          if (!item.isPreview && !shown.has(item.key)) dropped.push(item)
          continue
        }
        placed.set(item.key, position)
        shown.add(item.key)
        el.style.visibility = ''
        el.style.left = `${position.leftPx}px`
        el.style.top = `${position.topPx}px`
      }

      if (dropped.length > 0) {
        // A dropped newcomer never reached the screen, so it gives back its Minimum time between messages slot.
        for (const item of [...dropped].reverse()) {
          if (lastSpawnAtRef.current === item.spawnedAtMs) lastSpawnAtRef.current = item.previousSpawnAtMs
        }
        const droppedKeys = new Set(dropped.map((item) => item.key))
        removeLiveItems((entry) => droppedKeys.has(entry.key))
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
  }, [contained, overlayVisible, stageRect, items, settings, reducedMotion])

  if (!overlayVisible || (!contained && !portalTarget)) return null

  const fontFamily = OVERLAY_FONT_STACKS[settings.fontFamily]
  const stagePositionStyle = !contained && anchorToPlayer && stageRect
    ? {
        inset: 'auto',
        left: `${stageRect.left}px`,
        top: `${stageRect.top}px`,
        width: `${stageRect.width}px`,
        height: `${stageRect.height}px`,
      }
    : undefined

  const content = (
    <div
      ref={overlayRef}
      css={contained ? [overlayCss, containedOverlayCss] : overlayCss}
      aria-hidden='true'
      data-over-screen-overlay='true'
      data-overlay-contained={contained ? 'true' : undefined}
      data-overlay-anchored={!contained && anchorToPlayer && stageRect ? 'true' : undefined}
      data-overlay-source={source}
      data-text-animation={settings.textAnimation}
      data-emoji-animation={settings.emojiAnimation}
      data-font-family={settings.fontFamily}
      data-vertical-position={settings.verticalPosition}
      data-horizontal-align={settings.horizontalAlign}
      data-keep-clear-of-subtitles={String(settings.keepClearOfSubtitles)}
      data-display-time-mode={settings.displayTimeMode}
      style={{ fontFamily, opacity: String(settings.opacity), ...stagePositionStyle }}
    >
      {items.map((item) => {
        const isEmojiOnly = item.classified.kind === 'emoji-only'
        const sizePx = isEmojiOnly && settings.emojiOnlyEnlarged
          ? Math.round(settings.fontSizePx * 1.5)
          : settings.fontSizePx
        const typeClass = settings.styleByType ? `kind-${item.classified.kind}` : ''
        const layoutAnimation = layoutAnimationFor(item.animation)
        const classes = [
          'overlay-item',
          isEmojiOnly ? 'emoji-only' : 'text-bubble',
          typeClass,
          `anim-${layoutAnimation}`,
        ].filter(Boolean).join(' ')
        const positionStyle = layoutAnimation === 'scroll'
          ? { top: '12px', left: '0px' }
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
            data-overlay-duration-ms={String(item.durationMs)}
            style={{
              ...positionStyle,
              fontSize: `${sizePx}px`,
              animationDuration: `${item.durationMs}ms`,
              ...(item.isPreview && layoutAnimation === 'scroll'
                ? { animationDelay: `-${Math.round(item.durationMs * (0.14 + ((item.sampleIndex % 6) / 6) * 0.56))}ms` }
                : {}),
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
                            if (item.isPreview && previewActive) return
                            setTrackedLiveItems((current) =>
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
