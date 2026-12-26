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
import { raisedCaptionReachPx } from '../player/caption-position'
import { getFullscreenElement, subscribeFullscreen } from '../player/fullscreen'
import { getSettings } from '../settings'
import {
  BURST_END_SCALE,
  BURST_RISE_PX,
  classifyChatMessage,
  clampContainedOverlayPosition,
  chooseOverlayPlacement,
  computeOverlayDisplayDurationMs,
  computeOverlayItemRect,
  isOverlayCommandTrigger,
  overlapsOverlayRect,
  OVERLAY_FONT_STACKS,
  overlayRiseHeadroomPx,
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
  78% { opacity: 1; transform: translate3d(0, -24px, 0) scale(1.08); }
  100% { opacity: 0; transform: translate3d(0, -${BURST_RISE_PX}px, 0) scale(${BURST_END_SCALE}); }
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

  &[data-overlay-frozen='true'] .overlay-item {
    animation-play-state: paused;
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
  /** the picture `avatarOf` gave that would not draw */
  failedAvatar?: string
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
  /** False for the page below the site header, used while no player is on screen. */
  onPlayer: boolean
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

// The fixed site header paints under the overlay, so the stage stops at its bottom edge.
const siteHeaderBottom = (): number =>
  Math.max(0, document.querySelector('[data-site-header]')?.getBoundingClientRect().bottom ?? 0)

const findAnchoredPlayerRect = (): { stageRect?: StageRect, surface?: HTMLElement } => {
  if (typeof document === 'undefined' || getFullscreenElement()) return {}
  const headerBottom = siteHeaderBottom()
  for (const surface of document.querySelectorAll<HTMLElement>('[data-player-surface]')) {
    if (surface.closest('[data-miniplayer-corners], .dock-slot')) continue
    const raw = surface.getBoundingClientRect()
    const left = Math.max(0, raw.left)
    const top = Math.max(headerBottom, raw.top)
    const right = Math.min(window.innerWidth, raw.right)
    const bottom = Math.min(window.innerHeight, raw.bottom)
    const width = right - left
    const height = bottom - top
    if (width >= 200 && height >= 120) {
      return {
        stageRect: {
          left: Math.round(left),
          top: Math.round(top),
          width: Math.round(width),
          height: Math.round(height),
          onPlayer: true,
        },
        surface,
      }
    }
  }
  // The viewport without its scrollbars, as the overlay's own inset: 0 covered.
  const { clientWidth, clientHeight } = document.documentElement
  const top = Math.round(headerBottom)
  return { stageRect: { left: 0, top, width: clientWidth, height: Math.max(0, clientHeight - top), onPlayer: false } }
}

const sameStageRect = (a: StageRect | undefined, b: StageRect | undefined): boolean =>
  a === b || Boolean(a && b && a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height
    && a.onPlayer === b.onPlayer)

const findCaptionRoot = (overlay: HTMLElement, contained: boolean): Element | undefined =>
  contained
    ? (overlay.closest('[data-player-surface]') ?? undefined)
    : (getFullscreenElement() ?? findAnchoredPlayerRect().surface)

const CAPTION_SELECTOR = '[data-caption-overlay], [data-caption-window]'

const holdsCaption = (node: Node) =>
  node instanceof Element && (node.matches(CAPTION_SELECTOR) || node.querySelector(CAPTION_SELECTOR) !== null)

const isCaptionMutation = (record: MutationRecord) => {
  const target = record.target instanceof Element ? record.target : record.target.parentElement
  return Boolean(target?.closest(CAPTION_SELECTOR))
    || Array.from(record.addedNodes).some(holdsCaption)
    || Array.from(record.removedNodes).some(holdsCaption)
}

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
 * Each message shows for its whole display time and never over another or the live caption: a newcomer with no free spot
 * is skipped, one that loses its spot to a smaller player waits hidden for room, and one the caption covers waits hidden
 * in place.
 */
type OverlayTimer = {
  timer?: ReturnType<typeof setTimeout>
  startedAt: number
  remainingMs: number
}

export const OverScreenOverlay = (
  {
    settings,
    event,
    resetSeq,
    previewActive = false,
    contained = false,
    paused = false,
    freeze = false,
    anchorToPlayer = false,
    broadcaster,
    mentionNames,
    source,
    avatarOf,
  }: {
    settings: OverScreenSettings
    event: OverlayChatEvent | undefined
    resetSeq: number
    previewActive?: boolean
    contained?: boolean
    paused?: boolean
    freeze?: boolean
    anchorToPlayer?: boolean
    broadcaster?: OverScreenBroadcaster
    mentionNames?: readonly string[]
    source?: string
    /** The picture of an author at each draw, for pictures a later change revokes, in place of each row's own. */
    avatarOf?: (authorId: string) => string | undefined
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
  const timersRef = useRef<Map<number, OverlayTimer>>(new Map())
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
  const freezeRef = useRef(freeze)
  freezeRef.current = freeze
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
    for (const entry of timersRef.current.values()) clearTimeout(entry.timer)
    timersRef.current.clear()
    liveItemsRef.current = []
    setLiveItems([])
  }

  const removeLiveItems = (drop: (entry: ActiveOverlayItem) => boolean) => {
    setTrackedLiveItems((current) => current.filter((entry) => {
      if (!drop(entry)) return true
      clearTimeout(timersRef.current.get(entry.key)?.timer)
      timersRef.current.delete(entry.key)
      return false
    }))
  }

  const scheduleRemoval = (key: number, delayMs: number) =>
    setTimeout(() => removeLiveItems((entry) => entry.key === key), Math.max(0, delayMs))

  useEffect(() => {
    freezeRef.current = freeze
    const now = Date.now()
    if (freeze) {
      for (const entry of timersRef.current.values()) {
        if (!entry.timer) continue
        clearTimeout(entry.timer)
        entry.timer = undefined
        entry.remainingMs = Math.max(0, entry.remainingMs - Math.max(0, now - entry.startedAt))
      }
      return
    }
    for (const [key, entry] of timersRef.current) {
      if (entry.timer) continue
      entry.startedAt = now
      entry.timer = scheduleRemoval(key, entry.remainingMs)
    }
  }, [freeze])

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
      const nowMs = Date.now()
      timersRef.current.set(key, {
        startedAt: nowMs,
        remainingMs: item.durationMs,
        timer: freezeRef.current ? undefined : scheduleRemoval(key, item.durationMs),
      })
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
    const captionRoot = findCaptionRoot(overlay, contained)

    const positionAll = () => {
      const containerWidth = contained
        ? overlay.clientWidth
        : (stageRect?.width ?? (overlay.clientWidth || window.innerWidth))
      const containerHeight = contained
        ? overlay.clientHeight
        : (stageRect?.height ?? (overlay.clientHeight || window.innerHeight))
      if (containerWidth <= 0 || containerHeight <= 0) return

      // A fixed band, and the live caption as an obstacle, so a caption that changes never moves a message.
      let subtitleClearancePx = 0
      let captionBox: OverlayPlacedRect | undefined
      if (settings.verticalPosition === 'bottom' && settings.keepClearOfSubtitles) {
        // Cues draw at 5% of the picture's smaller side, and the picture fits in the player: sized from the player, the
        // band never reserves too little and never changes with the rendition or when the caption layer goes away. It
        // reserves more than needed for a pillarboxed or letterboxed picture (a vertical video, a 2.39:1 film).
        const baseSize = 0.05 * Math.min(captionRoot?.clientWidth || containerWidth, captionRoot?.clientHeight || containerHeight)
        const rootFontPx = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 10
        const captionSize = getSettings().captionSize
        subtitleClearancePx = Math.ceil(raisedCaptionReachPx({ baseSize, captionSize, rootFontPx }) + 12)
        const capRect = captionRoot?.querySelector('[data-caption-window]')?.getBoundingClientRect()
        if (capRect && capRect.width > 0 && capRect.height > 0) {
          // 4px plus the placement gap stays inside the band's 12px, so a rounded stage size never hides a lane.
          const origin = overlay.getBoundingClientRect()
          captionBox = {
            leftPx: capRect.left - origin.left - 4,
            topPx: capRect.top - origin.top - 4,
            right: capRect.right - origin.left + 4,
            bottom: capRect.bottom - origin.top + 4,
          }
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
          // Covered by the caption, a shown message waits hidden in its own spot until the caption moves away.
          el.style.visibility = captionBox && overlapsOverlayRect(known, [captionBox]) ? 'hidden' : ''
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
            // Reduced motion swaps every animation for a fade in place.
            riseHeadroomPx: reducedMotion ? 0 : overlayRiseHeadroomPx(layoutAnimationFor(item.animation), height),
          }),
          captionBox ? [...placed.values(), captionBox] : placed.values(),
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

    // The caption appears, grows, is dragged and rises with the controls long after placement.
    let frame = 0
    const schedule = () => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        positionAll()
      })
    }
    const captionResize = captionRoot && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : undefined
    const observeCaption = () => {
      if (!captionRoot || !captionResize) return
      captionResize.disconnect()
      for (const el of captionRoot.querySelectorAll(CAPTION_SELECTOR)) captionResize.observe(el)
    }
    observeCaption()
    // Filtered to the caption: in fullscreen the overlay's own style writes land in this subtree and would loop.
    const captionMutations = captionRoot && typeof MutationObserver !== 'undefined'
      ? new MutationObserver((records) => {
        if (!records.some(isCaptionMutation)) return
        observeCaption()
        schedule()
      })
      : undefined
    if (captionRoot) {
      captionMutations?.observe(captionRoot, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['class', 'style'],
      })
    }

    return () => {
      observer?.disconnect()
      captionResize?.disconnect()
      captionMutations?.disconnect()
      cancelAnimationFrame(frame)
      if (!contained && typeof window !== 'undefined') {
        window.removeEventListener('resize', positionAll)
      }
    }
  }, [contained, overlayVisible, stageRect, items, settings, reducedMotion, portalTarget])

  if (!overlayVisible || (!contained && !portalTarget)) return null

  const fontFamily = OVERLAY_FONT_STACKS[settings.fontFamily]
  const stagePositionStyle = stageRect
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
      data-overlay-anchored={stageRect?.onPlayer ? 'true' : undefined}
      data-overlay-frozen={freeze ? 'true' : undefined}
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
        const drawn = avatarOf && !item.isPreview && item.authorId ? avatarOf(item.authorId) : item.authorAvatar
        const avatar = drawn !== item.failedAvatar ? drawn : undefined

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
                    ? avatar
                      ? (
                        <img
                          className='overlay-avatar'
                          src={avatar}
                          alt=''
                          referrerpolicy='no-referrer'
                          onError={() => {
                            if (item.isPreview && previewActive) return
                            setTrackedLiveItems((current) =>
                              current.map((entry) => entry.key === item.key ? { ...entry, failedAvatar: avatar } : entry),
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
                  <span dir='auto'>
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
