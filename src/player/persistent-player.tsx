import type { DocumentPipHandle, DocumentPipKind } from './document-pip'
import type { MiniplayerAspect, MiniplayerRect, MiniplayerResizeEdge } from './miniplayer-size'
import type { ShortsWheelStep } from './shorts-miniplayer-wheel'
import type { UpNext } from './up-next'

import { css } from '@emotion/react'
import { GripHorizontal, Maximize2, Pause, Play, X } from 'lucide-react'
import { createPortal } from 'preact/compat'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { useQuery } from 'urql'
import { Link, useLocation, useSearch } from 'wouter'

import { useDismissed } from '../components/dismissed-videos'
import { setMobileSearchOpen, shouldCollapseMiniplayer, useMobileSearchOpen } from '../components/mobile-search'
import { isPastStreamVideo } from '../feeds/filter'
import { useRecordWatched } from '../history/record'
import { party } from '../party'
import { useFollowing, useGuest } from '../party/use-party'
import { getSettings, subscribeSettings, updateSettings, useSetting } from '../settings'
import { isAllowedWithHideShorts } from '../shorts-filter'
import { isSpaceTarget, isTypingTarget } from './controls'
import { isDocumentPipSupported, openDocumentPipWindow } from './document-pip'
import {
  clampMiniplayerWidth,
  draggedMiniplayerWidth,
  fknInsetTop,
  MINIPLAYER_META_HEIGHT,
  MINIPLAYER_MOVE_LARGE_STEP,
  MINIPLAYER_MOVE_STEP,
  miniplayerBoxHeight,
  miniplayerPositionBounds,
  miniplayerWidthBounds,
  nudgeMiniplayerPosition,
  positionFromCoords,
  resizedMiniplayerRect,
  resolveMiniplayerRect,
  stepMiniplayerWidth,
  subscribeFknInsetTop,
} from './miniplayer-size'
import {
  allowNextMiniplayerDock, closePlayer, exitClipMode, getPlayerSession, hasShortsPipReturnHandler, invokeShortsPipReturn,
  openPlayer, playerHost, registerDocumentPipController, registerPlayerDock, returnPlayerFromPip, setDocumentPipActive,
  setTheater, updateShortsFeed, usePlayerSession,
} from './session'
import { nextTheaterMode } from './theater'
import { upNextHref } from './end-screen'
import { AmbientGlow } from './ambient-glow'
import { setClipParams } from './clips'
import { getFullscreenElement, subscribeFullscreen } from './fullscreen'
import { shortsHrefFor } from './links'
import { startPipOnLeave } from './pip-on-leave'
import { PlayerFrame } from './player-frame'
import { SHORTS_FEED_QUERY } from './shorts-feed-query'
import { useEasterEggOverlay } from '../easter-egg/header-bridge'
import { useDeArrow } from './dearrow'
import { useEffectiveChapters } from './use-effective-chapters'
import { useSponsorSegments } from './sponsorblock'
import { hasNextInQueue, markPlayed, nextQueueIndex, pickAutoplay, previousQueueIndex } from './up-next'
import { NO_QUEUE, nextInQueueIndex, previousInQueueIndex, syncQueueVideo, useQueue } from './queue'
import VideoPlayer from './video-player'
import { toggleVideoMute } from './volume'
import { conversationOf, descriptionOf, WATCH_META_QUERY } from './watch-query'

const style = css`
  /* The dock is always mounted so the player's DOM home has somewhere to live
     even before a route claims it. It only becomes VISIBLE once a video is
     playing and no route is showing it. */
  position: fixed;
  right: 1.6rem;
  bottom: calc(1.6rem + var(--phone-bar-height, 0px));
  z-index: 1500;
  width: 40rem;
  max-width: calc(100vw - 3.2rem);
  border-radius: 1.2rem;
  overflow: visible;
  background: var(--bg-subtle);
  box-shadow: 0 2px 5px rgba(0, 0, 0, 0.16), 0 3px 6px rgba(0, 0, 0, 0.2);

  &.hidden {
    /* Moved off-screen rather than hidden with display none: the player lives
       in here, and a display-none ancestor gives the video element a zero-sized
       box. Shaka's restrictToElementSize then filters every variant away and
       the next quality decision picks the floor. Off-screen, the element keeps
       its real dimensions. */
    position: fixed;
    left: -20000px;
    top: 0;
    right: auto;
    bottom: auto;
    width: 40rem;
    box-shadow: none;
    pointer-events: none;
  }

  /* above the lines under it, which the knob overhangs as on youtube.com */
  .dock-slot {
    position: relative;
    z-index: 1;
    border-radius: 1.2rem 1.2rem 0 0;
  }

  .dock-slot [data-player-root] {
    border-radius: 1.2rem 1.2rem 0 0;
    overflow: visible;
  }

  .dock-slot [data-player-root] video,
  .dock-slot [data-player-root] .poster {
    border-radius: 1.2rem 1.2rem 0 0;
  }

  .dock-meta {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    height: 7.6rem;
    padding: 1.2rem 1.2rem 1.2rem 1.6rem;
    border-radius: 0 0 1.2rem 1.2rem;
    cursor: grab;
    touch-action: none;
  }

  .dock-text {
    flex: 1 1 auto;
    min-width: 0;
  }

  .dock-move {
    flex: none;
    display: grid;
    place-items: center;
    width: 3.2rem;
    height: 3.2rem;
    padding: 0;
    border: none;
    border-radius: 0.6rem;
    background: transparent;
    color: var(--text-secondary);
    cursor: grab;
    touch-action: none;
    transition: background 0.15s ease, color 0.15s ease;
  }

  .dock-move:hover,
  .dock-move:focus-visible {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .dock-move:focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: 1px;
  }

  .dock-clip-exit {
    flex: none;
    height: 2.8rem;
    padding: 0 0.9rem;
    border: 1px solid var(--border);
    border-radius: 1.4rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font: inherit;
    font-size: 1.2rem;
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
    touch-action: manipulation;
  }

  .dock-clip-exit:hover,
  .dock-clip-exit:focus-visible {
    background: var(--bg-chip-hover);
  }

  &.moving,
  &.moving .dock-meta,
  &.moving .dock-move,
  &.moving .dock-slot {
    cursor: grabbing;
    user-select: none;
  }

  &.moving .dock-slot,
  &.moving .dock-text {
    pointer-events: none;
  }

  .dock-title,
  .dock-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .dock-title {
    display: block;
    color: var(--text-primary);
    font-size: 1.4rem;
    font-weight: 500;
    line-height: 2rem;
    text-decoration: none;
  }

  .dock-byline {
    display: flex;
    margin-top: 0.4rem;
    color: var(--text-secondary);
    font-size: 1.2rem;
    line-height: 1.8rem;
  }

  .dock-index {
    flex: none;
  }

  .dock-index::before {
    content: '•';
    margin: 0 0.4rem;
  }

  &.resizing .dock-slot,
  &.resizing .dock-meta {
    pointer-events: none;
    user-select: none;
  }

  .resize-handle {
    position: absolute;
    touch-action: none;
  }

  .resize-left {
    top: 1.4rem;
    left: 0;
    bottom: 0.8rem;
    width: 0.8rem;
    z-index: 3;
    cursor: ew-resize;
  }

  .resize-right {
    top: 4rem;
    right: 0;
    bottom: 1.4rem;
    width: 0.8rem;
    z-index: 3;
    cursor: ew-resize;
  }

  /* leave the top-right 4rem clear for the Close miniplayer button */
  .resize-top {
    top: 0;
    left: 1.4rem;
    right: 4rem;
    height: 0.8rem;
    z-index: 3;
    cursor: ns-resize;
  }

  .resize-bottom {
    left: 0.8rem;
    right: 1.4rem;
    bottom: 0;
    height: 0.8rem;
    z-index: 3;
    cursor: ns-resize;
  }

  .resize-corner {
    top: 0;
    left: 0;
    width: 1.4rem;
    height: 1.4rem;
    z-index: 4;
    cursor: nwse-resize;
  }

  .resize-bottom-right {
    right: 0;
    bottom: 0;
    width: 1.4rem;
    height: 1.4rem;
    z-index: 4;
    cursor: nwse-resize;
  }

  .resize-corner:focus-visible {
    outline: none;
  }

  .resize-corner::after {
    content: '';
    position: absolute;
    inset: 0;
    border-top: 2px solid #ffffff;
    border-left: 2px solid #ffffff;
    border-top-left-radius: 1.2rem;
    filter: drop-shadow(0 0 2px rgba(0, 0, 0, 0.6));
    opacity: 0;
    transition: opacity 0.15s ease;
    pointer-events: none;
  }

  .resize-bottom-right::after {
    content: '';
    position: absolute;
    inset: 0;
    border-right: 2px solid #ffffff;
    border-bottom: 2px solid #ffffff;
    border-bottom-right-radius: 1.2rem;
    filter: drop-shadow(0 0 2px rgba(0, 0, 0, 0.6));
    opacity: 0;
    transition: opacity 0.15s ease;
    pointer-events: none;
  }

  &:hover .resize-corner::after,
  &:hover .resize-bottom-right::after {
    opacity: 0.65;
  }

  .resize-corner:hover::after,
  .resize-corner:focus-visible::after,
  &.resizing[data-resize-edge='top-left'] .resize-corner::after,
  .resize-bottom-right:hover::after,
  &.resizing[data-resize-edge='bottom-right'] .resize-bottom-right::after {
    opacity: 1;
    border-color: var(--accent);
  }

  .resize-left::after,
  .resize-right::after {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    width: 2px;
    background: var(--accent);
    opacity: 0;
    transition: opacity 0.15s ease;
    pointer-events: none;
  }

  .resize-left::after {
    left: 0;
  }

  .resize-right::after {
    right: 0;
  }

  .resize-left:hover::after,
  &.resizing[data-resize-edge='left'] .resize-left::after,
  .resize-right:hover::after,
  &.resizing[data-resize-edge='right'] .resize-right::after {
    opacity: 0.9;
  }

  .resize-top::after,
  .resize-bottom::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    height: 2px;
    background: var(--accent);
    opacity: 0;
    transition: opacity 0.15s ease;
    pointer-events: none;
  }

  .resize-top::after {
    top: 0;
  }

  .resize-bottom::after {
    bottom: 0;
  }

  .resize-top:hover::after,
  &.resizing[data-resize-edge='top'] .resize-top::after,
  .resize-bottom:hover::after,
  &.resizing[data-resize-edge='bottom'] .resize-bottom::after {
    opacity: 0.9;
  }

  &.compact {
    left: 0;
    right: 0;
    bottom: var(--phone-player-bottom, var(--phone-bar-height, 0px));
    top: auto;
    width: auto;
    max-width: none;
    height: var(--phone-player-height, 5.6rem);
    display: flex;
    align-items: center;
    gap: 0.8rem;
    padding: 0 0.4rem 0 0.8rem;
    padding-left: max(0.8rem, env(safe-area-inset-left, 0px));
    padding-right: max(0.4rem, env(safe-area-inset-right, 0px));
    border-radius: 0;
    box-shadow: 0 -1px var(--border-subtle);
    overflow: hidden;
  }

  .compact-progress {
    position: absolute;
    inset: auto 0 0;
    height: 0.3rem;
    background: var(--border);
    pointer-events: none;
  }

  .compact-progress > span {
    display: block;
    height: 100%;
    background: var(--brand);
  }

  &.compact .dock-slot {
    flex: none;
    width: 7.2rem;
    height: 4rem;
    border-radius: 0.6rem;
    overflow: hidden;
    background: #000;
  }

  &.compact[data-miniplayer-aspect='vertical'] .dock-slot {
    width: 3.2rem;
    height: 4.4rem;
  }

  &.compact .dock-slot .player-host,
  &.compact .dock-slot div:has(> [data-player-root]),
  &.compact .dock-slot [data-player-root] {
    width: 100%;
    height: 100%;
    aspect-ratio: auto;
    border-radius: 0.6rem;
    overflow: hidden;
  }

  &.compact .dock-slot .bar,
  &.compact .dock-slot div:has(> .scrubber),
  &.compact .dock-slot .scrubber {
    display: none;
  }

  &.compact .dock-meta {
    flex: 1 1 auto;
    min-width: 0;
    height: auto;
    padding: 0;
    cursor: default;
    touch-action: auto;
  }

  &.compact .dock-byline {
    margin-top: 0.1rem;
  }

  &.compact .compact-actions {
    display: flex;
    align-items: center;
    gap: 0.2rem;
    flex: none;
  }

  &.compact .compact-button {
    display: grid;
    place-items: center;
    width: 4.4rem;
    height: 4.4rem;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: var(--text-primary);
    cursor: pointer;
    transition: background 0.15s ease;
  }

  &.compact .compact-button:hover,
  &.compact .compact-button:focus-visible {
    background: var(--bg-hover);
  }

  &.compact .compact-button:last-child {
    width: 4.8rem;
    height: 4.8rem;
  }

  &.compact .compact-button:focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: 1px;
  }
`

const DRAG_THRESHOLD = 5

const isInteractiveDragControl = (target: EventTarget | null) =>
  target instanceof Element
  && Boolean(target.closest('button:not(.dock-move), input, select, textarea, [role="slider"], [role="button"], [role="switch"], [role="menu"], .settings-menu, .volume, .filmstrip-track, .resize-handle, .scrubber, .mini-volume'))

const readViewport = () => (typeof document === 'undefined'
  ? { width: 1280, height: 800, inset: 0 }
  : {
      width: document.documentElement.clientWidth || window.innerWidth || 1280,
      height: (document.documentElement.clientHeight || window.innerHeight || 800)
        - (Number.parseFloat(document.documentElement.style.getPropertyValue('--phone-bar-height')) || 0),
      inset: fknInsetTop(),
    })

/**
 * The one player instance, mounted above the router.
 *
 * It renders into a detached host node that `claimPlayer` moves between a
 * route's own layout and this dock. Nothing here re-renders when the player
 * moves: the host node's identity never changes, so the portal below keeps
 * targeting the same container wherever that container has been moved to.
 *
 * Closing is an explicit action. Leaving the watch page is not one, which is
 * the difference between this and the old in-route player.
 */
const PersistentPlayer = ({ phone, lastPage }: { phone: boolean, lastPage: { readonly current: string } }) => {
  const session = usePlayerSession()
  const [location, navigate] = useLocation()
  const easterEggOverlay = useEasterEggOverlay()
  const search = useSearch()
  const watchRoutePending = location === '/watch'
    && Boolean(session.videoId)
    && new URLSearchParams(search).get('v') === session.videoId
    && session.kind !== 'short'
  const docked = Boolean(session.videoId)
    && !session.claimed
    && !watchRoutePending
    && location !== '/easter-egg'
    && !easterEggOverlay.open
  const [autoplay, setAutoplay] = useState(() => getSettings().autoplay)
  useEffect(() => subscribeSettings(settings => setAutoplay(settings.autoplay)), [])
  const shortsAutoplay = useSetting('shortsAutoplay')
  const dismissed = useDismissed()
  const ambientMode = useSetting('ambientMode')
  const annotations = useSetting('annotations')
  const timedComments = useSetting('timedComments')
  const storedMiniplayerWidth = useSetting('miniplayerWidth')
  const storedMiniplayerPosition = useSetting('miniplayerPosition')
  const [verticalWidth, setVerticalWidth] = useState<number | undefined>(undefined)
  const asideRef = useRef<HTMLElement>(null)
  const metaRef = useRef<HTMLDivElement>(null)
  const [viewport, setViewport] = useState(readViewport)
  const [drag, setDrag] = useState<{ edge: MiniplayerResizeEdge, width: number, rect?: MiniplayerRect } | undefined>(undefined)
  const [dragMove, setDragMove] = useState<MiniplayerRect | undefined>(undefined)
  const stopDragRef = useRef<(() => void) | undefined>(undefined)
  const [ambientVideo, setAmbientVideo] = useState<HTMLVideoElement | null>(null)
  const ambientVideoRef = useRef<HTMLVideoElement | null>(null)
  ambientVideoRef.current = ambientVideo
  const [fullscreen, setFullscreen] = useState(false)
  const isShort = session.kind === 'short'
  const aspect: MiniplayerAspect = docked && isShort ? 'vertical' : 'landscape'
  const canDocumentPip = isDocumentPipSupported()
  const [inDocumentPip, setInDocumentPip] = useState(false)
  const pipHandleRef = useRef<DocumentPipHandle | undefined>(undefined)
  const pipOpeningRef = useRef(false)
  const activePipKindRef = useRef<DocumentPipKind>(isShort ? 'short' : 'video')
  const mobileSearchOpen = useMobileSearchOpen()
  const compact = !inDocumentPip && shouldCollapseMiniplayer({ docked, phone, isShort, viewportWidth: viewport.width, mobileSearchOpen })
  const togglePlayRef = useRef<(() => void) | undefined>(undefined)
  const toggleCaptionRef = useRef<(() => void) | undefined>(undefined)
  const seekByRef = useRef<((delta: number) => void) | undefined>(undefined)
  const onNextRef = useRef<(() => void) | undefined>(undefined)
  const onPreviousRef = useRef<(() => void) | undefined>(undefined)
  const [videoPaused, setVideoPaused] = useState(() => Boolean(session.paused))

  useEffect(() => {
    if (!ambientVideo) {
      setVideoPaused(Boolean(session.paused))
      return
    }
    const sync = () => setVideoPaused(ambientVideo.paused)
    sync()
    ambientVideo.addEventListener('play', sync)
    ambientVideo.addEventListener('playing', sync)
    ambientVideo.addEventListener('pause', sync)
    ambientVideo.addEventListener('ended', sync)
    ambientVideo.addEventListener('loadedmetadata', sync)
    return () => {
      ambientVideo.removeEventListener('play', sync)
      ambientVideo.removeEventListener('playing', sync)
      ambientVideo.removeEventListener('pause', sync)
      ambientVideo.removeEventListener('ended', sync)
      ambientVideo.removeEventListener('loadedmetadata', sync)
    }
  }, [ambientVideo, session.paused])

  useEffect(() => {
    if (!docked) {
      stopDragRef.current?.()
      return
    }
    const update = () => {
      const next = readViewport()
      setViewport(current => (
        current.width === next.width && current.height === next.height && current.inset === next.inset
          ? current
          : next
      ))
    }
    update()
    window.addEventListener('resize', update)
    const unsubscribeInset = subscribeFknInsetTop(update)
    return () => {
      window.removeEventListener('resize', update)
      unsubscribeInset()
    }
  }, [docked])

  useEffect(() => {
    if (compact) stopDragRef.current?.()
  }, [compact])

  useEffect(() => () => {
    stopDragRef.current?.()
  }, [])

  const bounds = miniplayerWidthBounds(viewport.width, viewport.height, aspect)
  const desiredWidth = aspect === 'vertical' ? verticalWidth : storedMiniplayerWidth
  const renderedWidth = dragMove
    ? dragMove.width
    : drag
      ? drag.width
      : clampMiniplayerWidth(desiredWidth, viewport.width, viewport.height, aspect)

  const currentMetaHeight = () => metaRef.current?.offsetHeight || MINIPLAYER_META_HEIGHT
  const boxHeight = miniplayerBoxHeight(renderedWidth, MINIPLAYER_META_HEIGHT, aspect)

  const positionedRect = dragMove
    ?? drag?.rect
    ?? (storedMiniplayerPosition !== undefined
      ? resolveMiniplayerRect(storedMiniplayerPosition, renderedWidth, boxHeight, viewport.width, viewport.height)
      : undefined)

  const startMoveDrag = useCallback((event: PointerEvent) => {
    if (event.button !== 0 || !docked || compact) return
    if (isInteractiveDragControl(event.target)) return
    const aside = asideRef.current
    if (!aside) return
    stopDragRef.current?.()

    const handle = event.currentTarget as HTMLElement
    const pointerId = event.pointerId
    const startX = event.clientX
    const startY = event.clientY
    const liveViewport = readViewport()
    setViewport(liveViewport)
    const measuredRect = aside.getBoundingClientRect()
    const startWidth = Math.round(measuredRect.width) || renderedWidth
    const startHeight = Math.round(measuredRect.height) || miniplayerBoxHeight(startWidth, currentMetaHeight(), aspect)
    const startLeft = Math.round(measuredRect.left)
    const startTop = Math.round(measuredRect.top)
    let moved = false
    let latestRect: MiniplayerRect = { left: startLeft, top: startTop, width: startWidth, height: startHeight }
    let clickCleanupTimer: ReturnType<typeof setTimeout> | undefined

    const computeMovedRect = (point: PointerEvent): MiniplayerRect => {
      const nextViewport = readViewport()
      const moveBounds = miniplayerPositionBounds(nextViewport.width, nextViewport.height, startWidth, startHeight)
      return {
        left: Math.round(Math.min(moveBounds.maxLeft, Math.max(moveBounds.minLeft, startLeft + (point.clientX - startX)))),
        top: Math.round(Math.min(moveBounds.maxTop, Math.max(moveBounds.minTop, startTop + (point.clientY - startY)))),
        width: startWidth,
        height: startHeight,
      }
    }

    const suppressNextClick = (clickEvent: Event) => {
      clickEvent.preventDefault()
      clickEvent.stopPropagation()
      window.removeEventListener('click', suppressNextClick, true)
      if (clickCleanupTimer !== undefined) {
        clearTimeout(clickCleanupTimer)
        clickCleanupTimer = undefined
      }
    }

    let finished = false
    const finish = (commit: boolean, finalEvent?: PointerEvent) => {
      if (finished) return
      finished = true
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      window.removeEventListener('blur', onBlur)
      stopDragRef.current = undefined
      if (finalEvent) {
        const dist = Math.hypot(finalEvent.clientX - startX, finalEvent.clientY - startY)
        if (moved || dist >= DRAG_THRESHOLD) {
          moved = true
          latestRect = computeMovedRect(finalEvent)
        }
      }
      setDragMove(undefined)
      try {
        if (handle.hasPointerCapture?.(pointerId)) handle.releasePointerCapture(pointerId)
      } catch {
        // ignore if capture was already released
      }
      if (moved) {
        window.addEventListener('click', suppressNextClick, true)
        clickCleanupTimer = setTimeout(() => {
          window.removeEventListener('click', suppressNextClick, true)
          clickCleanupTimer = undefined
        }, 50)
      }
      if (commit && moved) {
        const commitViewport = readViewport()
        const commitBounds = miniplayerPositionBounds(commitViewport.width, commitViewport.height, latestRect.width, latestRect.height)
        updateSettings({ miniplayerPosition: positionFromCoords(latestRect.left, latestRect.top, commitBounds) })
      }
    }

    const onMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return
      const dist = Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY)
      if (!moved && dist < DRAG_THRESHOLD) return
      if (!moved) {
        moved = true
        try {
          handle.setPointerCapture?.(pointerId)
        } catch {
          // ignore synthetic events that cannot capture pointers
        }
      }
      latestRect = computeMovedRect(moveEvent)
      setDragMove(latestRect)
    }

    const onUp = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== pointerId) return
      finish(true, upEvent)
    }

    const onCancel = (cancelEvent: PointerEvent) => {
      if (cancelEvent.pointerId !== pointerId) return
      finish(false)
    }

    const onBlur = () => finish(false)

    stopDragRef.current = () => finish(false)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    window.addEventListener('blur', onBlur)
  }, [docked, renderedWidth])

  const startResize = useCallback((edge: MiniplayerResizeEdge) => (event: PointerEvent) => {
    if (event.button !== 0 || !docked) return
    event.preventDefault()
    event.stopPropagation()
    stopDragRef.current?.()

    const handle = event.currentTarget as HTMLElement
    const pointerId = event.pointerId
    const startX = event.clientX
    const startY = event.clientY
    const liveViewport = readViewport()
    setViewport(liveViewport)
    const metaHeight = currentMetaHeight()
    const measuredRect = asideRef.current?.getBoundingClientRect()
    const startWidth = Math.round(measuredRect?.width ?? renderedWidth)
    const startHeight = Math.round(measuredRect?.height ?? miniplayerBoxHeight(startWidth, metaHeight))
    const anchoredMove = storedMiniplayerPosition !== undefined || edge === 'right' || edge === 'bottom' || edge === 'bottom-right'
    const startRect: MiniplayerRect = measuredRect
      ? {
          left: Math.round(measuredRect.left),
          top: Math.round(measuredRect.top),
          width: startWidth,
          height: startHeight,
        }
      : resolveMiniplayerRect(storedMiniplayerPosition, startWidth, startHeight, liveViewport.width, liveViewport.height)
    let lastWidth = startWidth
    let lastRect: MiniplayerRect | undefined = anchoredMove ? startRect : undefined
    let moved = false

    try {
      handle.setPointerCapture?.(pointerId)
    } catch {
      // ignore synthetic events that cannot capture pointers
    }

    const computeNext = (point: PointerEvent) => {
      const nextViewport = readViewport()
      if (anchoredMove) {
        const nextRect = resizedMiniplayerRect({
          startRect,
          edge,
          dx: point.clientX - startX,
          dy: point.clientY - startY,
          viewportWidth: nextViewport.width,
          viewportHeight: nextViewport.height,
          metaHeight,
          aspect,
        })
        return { width: nextRect.width, rect: nextRect }
      }
      return {
        width: draggedMiniplayerWidth({
          edge,
          startWidth,
          dx: startX - point.clientX,
          dy: startY - point.clientY,
          viewportWidth: nextViewport.width,
          viewportHeight: nextViewport.height,
          aspect,
        }),
        rect: undefined,
      }
    }

    let finished = false
    const finish = (commit: boolean, finalEvent?: PointerEvent) => {
      if (finished) return
      finished = true
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      window.removeEventListener('blur', onBlur)
      stopDragRef.current = undefined
      if (finalEvent && (finalEvent.clientX !== startX || finalEvent.clientY !== startY)) {
        moved = true
        const next = computeNext(finalEvent)
        lastWidth = next.width
        lastRect = next.rect
      }
      setDrag(undefined)
      try {
        if (handle.hasPointerCapture?.(pointerId)) handle.releasePointerCapture(pointerId)
      } catch {
        // ignore if capture was already released
      }
      if (commit && moved) {
        if (anchoredMove && lastRect) {
          const commitViewport = readViewport()
          const commitBounds = miniplayerPositionBounds(commitViewport.width, commitViewport.height, lastRect.width, lastRect.height)
          const nextPosition = positionFromCoords(lastRect.left, lastRect.top, commitBounds)
          if (aspect === 'vertical') {
            setVerticalWidth(lastRect.width)
            updateSettings({ miniplayerPosition: nextPosition })
          } else {
            updateSettings({
              miniplayerWidth: lastRect.width,
              miniplayerPosition: nextPosition,
            })
          }
        } else if (aspect === 'vertical') {
          setVerticalWidth(lastWidth)
        } else {
          updateSettings({ miniplayerWidth: lastWidth })
        }
      }
    }

    const onMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return
      if (moveEvent.clientX !== startX || moveEvent.clientY !== startY) moved = true
      const next = computeNext(moveEvent)
      lastWidth = next.width
      lastRect = next.rect
      setDrag({ edge, width: next.width, rect: next.rect })
    }

    const onUp = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== pointerId) return
      finish(true, upEvent)
    }

    const onCancel = (cancelEvent: PointerEvent) => {
      if (cancelEvent.pointerId !== pointerId) return
      finish(false)
    }

    const onBlur = () => finish(false)

    stopDragRef.current = () => finish(false)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    window.addEventListener('blur', onBlur)
    setDrag({ edge, width: startWidth, rect: lastRect })
  }, [docked, renderedWidth, storedMiniplayerPosition, aspect])

  const resetMiniplayerWidth = useCallback((event: MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
    stopDragRef.current?.()
    if (aspect === 'vertical') setVerticalWidth(undefined)
    else updateSettings({ miniplayerWidth: undefined })
  }, [aspect])

  const resetMiniplayerPosition = useCallback((event: MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
    stopDragRef.current?.()
    updateSettings({ miniplayerPosition: undefined })
  }, [])

  const stopHandleClick = useCallback((event: MouseEvent) => {
    event.stopPropagation()
  }, [])

  const onCornerKeyDown = useCallback((event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault()
      event.stopPropagation()
      const next = stepMiniplayerWidth(renderedWidth, 1, event.shiftKey, viewport.width, viewport.height, aspect)
      if (aspect === 'vertical') setVerticalWidth(next)
      else updateSettings({ miniplayerWidth: next })
      return
    }
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault()
      event.stopPropagation()
      const next = stepMiniplayerWidth(renderedWidth, -1, event.shiftKey, viewport.width, viewport.height, aspect)
      if (aspect === 'vertical') setVerticalWidth(next)
      else updateSettings({ miniplayerWidth: next })
      return
    }
    if (event.key === 'Home' || event.key === '0') {
      event.preventDefault()
      event.stopPropagation()
      if (aspect === 'vertical') setVerticalWidth(undefined)
      else updateSettings({ miniplayerWidth: undefined })
    }
  }, [renderedWidth, viewport.width, viewport.height, aspect])

  const onMoveKeyDown = useCallback((event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const step = event.shiftKey ? MINIPLAYER_MOVE_LARGE_STEP : MINIPLAYER_MOVE_STEP
    const height = miniplayerBoxHeight(renderedWidth, currentMetaHeight(), aspect)
    let dx = 0
    let dy = 0
    if (event.key === 'ArrowLeft') dx = -step
    else if (event.key === 'ArrowRight') dx = step
    else if (event.key === 'ArrowUp') dy = -step
    else if (event.key === 'ArrowDown') dy = step
    else if (event.key === 'Home' || event.key === '0') {
      event.preventDefault()
      event.stopPropagation()
      updateSettings({ miniplayerPosition: undefined })
      return
    } else {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    updateSettings({
      miniplayerPosition: nudgeMiniplayerPosition(
        storedMiniplayerPosition,
        dx,
        dy,
        renderedWidth,
        height,
        viewport.width,
        viewport.height,
      ),
    })
  }, [renderedWidth, storedMiniplayerPosition, viewport.width, viewport.height])

  const videoId = session.videoId
  const routeParams = location === '/watch' ? new URLSearchParams(search) : undefined
  const rawRouteIndex = Number(routeParams?.get('index'))
  const routePlaylistIndex = Number.isInteger(rawRouteIndex) && rawRouteIndex > 0 ? rawRouteIndex - 1 : undefined
  const watchRouteOwnsQuery = Boolean(
    videoId
    && (session.claimed || watchRoutePending)
    && session.kind !== 'short'
    && routeParams?.get('v') === videoId
    && (routeParams.get('list') ?? undefined) === session.list
    && routePlaylistIndex === session.index,
  )
  // the same document and variables as the watch route, so on the watch page both share its one /next
  const [{ data }] = useQuery({
    query: WATCH_META_QUERY,
    variables: { id: videoId ?? '', playlistId: session.list, playlistIndex: session.index },
    requestPolicy: watchRouteOwnsQuery ? 'cache-only' : 'cache-first',
    pause: !videoId,
  })
  const watch = videoId !== undefined && data?.watch?.id === videoId ? data.watch : undefined
  const rawTitle = watch?.title ?? session.title
  const deArrow = useDeArrow(videoId, { title: rawTitle ?? '', eager: true, allowThumbnail: false })
  const activeTitle = rawTitle ? deArrow.title : undefined
  useRecordWatched(ambientVideo, videoId === undefined ? undefined : {
    id: videoId,
    title: rawTitle ?? undefined,
    channel: watch?.channel ?? undefined,
    isShort,
    isLive: watch?.isLive === true,
    wasLive: isPastStreamVideo({ publishedText: watch?.publishedDateText }),
    clip: Boolean(session.clip || session.clipSuspended),
  })
  const effectiveChapters = useEffectiveChapters({
    channelChapters: watch?.chapters,
    transcriptPanel: watch?.transcriptPanel,
    disabled: isShort || watch?.isLive === true,
    requestPolicy: watchRouteOwnsQuery ? 'cache-only' : 'cache-first',
  })
  const segments = useSponsorSegments(watch && !watch.isLive ? watch.id : undefined)

  useEffect(() => {
    if (videoId) markPlayed(videoId)
    syncQueueVideo(videoId)
  }, [videoId])

  const queue = useQueue()
  const guest = useGuest()
  useFollowing()
  // a guest has the party's queue, which goes on after the party's videos and not after one of its own
  const localQueue = guest && queue.currentIndex < 0 && !party.follow.isOn(videoId ?? '') ? NO_QUEUE : queue
  const playlist = session.list !== undefined && watch?.playlist?.id === session.list ? watch.playlist : undefined
  const count = playlist?.items.length ?? 0
  const current = Math.min(Math.max(playlist?.currentIndex ?? 0, 0), Math.max(count - 1, 0))
  const localNextIndex = !playlist ? nextInQueueIndex(localQueue) : undefined
  const localPrevIndex = !playlist ? previousInQueueIndex(localQueue) : undefined
  const localPick = localNextIndex !== undefined ? localQueue.items[localNextIndex] : undefined
  // read when the video ends, since loop and shuffle change without re-rendering this
  const queued = () =>
    (playlist !== undefined && hasNextInQueue(current, count))
    || (!playlist && nextInQueueIndex(localQueue) !== undefined)

  const hideShorts = useSetting('hideShorts')
  const suggestions = useMemo(
    () => (watch?.related ?? []).filter(video => video.id !== videoId && isAllowedWithHideShorts(video, hideShorts)),
    [watch, videoId, hideShorts],
  )
  const preferred = watch?.autoplayId
  const autoplayPick = useMemo(
    () => (videoId ? pickAutoplay(suggestions, videoId, { preferred }) : undefined),
    [suggestions, videoId, preferred],
  )
  const pick = localPick ?? autoplayPick

  // the page a full screen player left behind, since a navigation would move the player out of full screen
  const behind = useRef<string | undefined>(undefined)

  // the watch page navigates; the miniplayer, and the watch page in full screen, play in place and leave the page alone
  const open = (target: UpNext) => {
    if (getPlayerSession().claimed) {
      if (!getFullscreenElement()) {
        navigate(upNextHref(target))
        return
      }
      behind.current ??= `${window.location.pathname}${window.location.search}`
      party.follow.setPage(upNextHref({ id: target.id, list: target.list, index: target.index }))
    }
    openPlayer({ videoId: target.id, startAt: target.startAt, title: target.title ?? undefined, list: target.list, index: target.index })
  }

  // once full screen ends, the watch page catches up with the video played in it, unless the page moved on meanwhile
  useEffect(() => {
    const follow = () => {
      if (getFullscreenElement()) return
      const left = behind.current
      behind.current = undefined
      const current = getPlayerSession()
      if (left !== `${window.location.pathname}${window.location.search}` || !current.videoId || !current.claimed) return
      if (new URLSearchParams(window.location.search).get('v') === current.videoId) return
      navigate(upNextHref({ id: current.videoId, list: current.list, index: current.index }))
    }
    return subscribeFullscreen(follow)
  }, [navigate])

  const queueEntry = (index: number | undefined) => {
    const item = index === undefined ? undefined : playlist?.items[index]
    return item && playlist && index !== undefined
      ? { id: item.id, title: item.title, thumbnail: item.thumbnail, list: playlist.id, index: (playlist.offset ?? 0) + index }
      : undefined
  }

  const expandHrefFor = (current = session): string => {
    if (!current.videoId) return '/'
    if (current.kind === 'short') return shortsHrefFor(current.videoId)
    const base = upNextHref({ id: current.videoId, list: current.list, index: current.index })
    if (!current.clip) return base
    const queryIndex = base.indexOf('?')
    const path = queryIndex >= 0 ? base.slice(0, queryIndex) : base
    const rawSearch = queryIndex >= 0 ? base.slice(queryIndex + 1) : ''
    const params = new URLSearchParams(rawSearch)
    setClipParams(params, current.clip)
    const qs = params.toString()
    return qs ? `${path}?${qs}` : path
  }
  const expandHref = expandHrefFor(session)

  const shortsItems = useMemo(() => {
    if (!isShort || !session.shortsFeed) return []
    return session.shortsFeed.items.filter(
      item => item.id === session.videoId || !dismissed.videos.has(item.id),
    )
  }, [isShort, session.shortsFeed, session.videoId, dismissed.videos])
  const shortIndex = isShort && session.videoId
    ? shortsItems.findIndex(item => item.id === session.videoId)
    : -1
  const hasPreviousShort = isShort && shortIndex > 0
  const hasNextShort = isShort && shortIndex >= 0 && shortIndex < shortsItems.length - 1
  const hasNextShortRef = useRef(hasNextShort)
  hasNextShortRef.current = hasNextShort

  const shouldFetchMoreShorts = Boolean(
    docked && isShort && session.shortsFeed && (
      session.shortsFeed.needsInitialFeed
      || (session.shortsFeed.cursor && shortIndex >= 0 && shortIndex >= shortsItems.length - 2)
    ),
  )
  const [{ data: shortsFeedData }] = useQuery({
    query: SHORTS_FEED_QUERY,
    variables: {
      seed: session.shortsFeed?.seed ?? session.videoId,
      sequence: session.shortsFeed?.sequence,
      cursor: session.shortsFeed?.needsInitialFeed ? undefined : (session.shortsFeed?.cursor ?? undefined),
    },
    pause: !shouldFetchMoreShorts,
  })
  const lastMergedShortsPageRef = useRef<unknown>(undefined)
  useEffect(() => {
    const nextPage = shortsFeedData?.shorts
    const current = getPlayerSession()
    if (!nextPage || !isShort || !current.shortsFeed || lastMergedShortsPageRef.current === nextPage) return
    lastMergedShortsPageRef.current = nextPage
    const existingIds = new Set(current.shortsFeed.items.map(item => item.id))
    const merged = [
      ...current.shortsFeed.items,
      ...nextPage.items.filter(item => !existingIds.has(item.id)).map(item => ({
        id: item.id,
        title: item.title,
        poster: item.poster,
      })),
    ]
    updateShortsFeed({
      ...current.shortsFeed,
      items: merged,
      cursor: nextPage.cursor ?? null,
      needsInitialFeed: false,
    })
  }, [shortsFeedData, isShort])

  const focusAfterStepRef = useRef<'prev' | 'next' | undefined>(undefined)
  const stepShort = useCallback((delta: ShortsWheelStep) => {
    const target = shortsItems[shortIndex + delta]
    if (!target) return
    const activeEl = typeof document !== 'undefined' ? document.activeElement : null
    const pipActiveEl = pipHandleRef.current?.window.document.activeElement
    const focused = pipActiveEl ?? activeEl
    if (focused instanceof Element && focused.matches(':focus-visible')) {
      if (focused.closest('.short-prev')) focusAfterStepRef.current = 'prev'
      else if (focused.closest('.short-next')) focusAfterStepRef.current = 'next'
    }
    openPlayer({
      videoId: target.id,
      startAt: 0,
      title: target.title ?? undefined,
      poster: target.poster ?? undefined,
      channelName: target.channelName ?? undefined,
      kind: 'short',
      shortsFeed: getPlayerSession().shortsFeed,
    })
    pipHandleRef.current?.syncStyles()
  }, [shortsItems, shortIndex])
  const stepShortRef = useRef(stepShort)
  stepShortRef.current = stepShort

  useLayoutEffect(() => {
    const intent = focusAfterStepRef.current
    if (!intent) return
    focusAfterStepRef.current = undefined
    const root = playerHost()
    const selector = intent === 'next' ? '.short-next' : '.short-prev'
    const preferred = root.querySelector<HTMLButtonElement>(selector)
    const fallback = root.querySelector<HTMLButtonElement>(intent === 'next' ? '.short-prev' : '.short-next')
    const target = preferred && !preferred.disabled
      ? preferred
      : fallback && !fallback.disabled
        ? fallback
        : root.querySelector<HTMLButtonElement>('.play, .expand')
    target?.focus({ preventScroll: true })
  }, [session.videoId])

  const restoreHostFromPipWithResume = useCallback(() => {
    setDocumentPipActive(false)
    const currentVideo = ambientVideoRef.current
    const shouldResume = Boolean(currentVideo && !currentVideo.paused && !currentVideo.ended)
    returnPlayerFromPip()
    if (shouldResume && currentVideo?.paused) void currentVideo.play().catch(() => {})
  }, [])

  const completePipReturn = useCallback(() => {
    const current = getPlayerSession()
    const onShortsRoute = typeof window !== 'undefined' && window.location.pathname.startsWith('/shorts/')
    if (current.kind === 'short' && onShortsRoute && hasShortsPipReturnHandler()) {
      const currentVideo = ambientVideoRef.current
      const payload = {
        videoId: current.videoId ?? '',
        startAt: currentVideo?.currentTime ?? current.startAt ?? 0,
        playing: Boolean(currentVideo && !currentVideo.paused && !currentVideo.ended),
        feed: current.shortsFeed,
      }
      closePlayer()
      returnPlayerFromPip()
      if (payload.videoId) invokeShortsPipReturn(payload)
      return
    }
    restoreHostFromPipWithResume()
  }, [restoreHostFromPipWithResume])

  const closeDocumentPip = useCallback(() => {
    pipOpeningRef.current = false
    const handle = pipHandleRef.current
    pipHandleRef.current = undefined
    setInDocumentPip(false)
    if (handle) {
      handle.close()
      return
    }
    completePipReturn()
  }, [completePipReturn])

  const toggleMiniplayer = () => {
    const current = getPlayerSession()
    if (!current.videoId) return
    if (pipHandleRef.current) {
      const onShortsRoute = typeof window !== 'undefined' && window.location.pathname.startsWith('/shorts/')
      const targetHref = expandHrefFor(current)
      closeDocumentPip()
      window.focus()
      if (current.claimed || (current.kind === 'short' && onShortsRoute && hasShortsPipReturnHandler())) return
      setMobileSearchOpen(false)
      navigate(targetHref)
      return
    }
    setMobileSearchOpen(false)
    if (current.claimed) allowNextMiniplayerDock()
    navigate(current.claimed ? lastPage.current : expandHrefFor(current))
  }
  const toggleMiniplayerRef = useRef(toggleMiniplayer)
  toggleMiniplayerRef.current = toggleMiniplayer

  const handlePipKeyDown = useCallback((event: KeyboardEvent) => {
    if (event.defaultPrevented || isTypingTarget(event.target)) return
    // duck typed: an element of the PiP document is no instance of the opener's Element
    if ((event.target as Element | null)?.closest?.('[role="dialog"]')) return
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const key = event.key
    const current = getPlayerSession()
    if (current.kind === 'short') {
      switch (key) {
        case 'ArrowDown':
          event.preventDefault()
          stepShortRef.current(1)
          return
        case 'ArrowUp':
          event.preventDefault()
          stepShortRef.current(-1)
          return
        case ' ':
          if (isSpaceTarget(event.target)) return
          // falls through
        case 'k':
          event.preventDefault()
          togglePlayRef.current?.()
          return
        case 'm':
          if (ambientVideoRef.current) {
            event.preventDefault()
            updateSettings(toggleVideoMute(ambientVideoRef.current))
          }
          return
        case 'c':
          event.preventDefault()
          toggleCaptionRef.current?.()
          return
        case 'i':
          event.preventDefault()
          toggleMiniplayerRef.current()
          return
        case 'Escape':
          event.preventDefault()
          closeDocumentPip()
          return
      }
      return
    }
    switch (key) {
      case ' ':
        if (isSpaceTarget(event.target)) return
        // falls through
      case 'k':
        event.preventDefault()
        togglePlayRef.current?.()
        return
      case 'ArrowLeft':
        event.preventDefault()
        seekByRef.current?.(-5)
        return
      case 'ArrowRight':
        event.preventDefault()
        seekByRef.current?.(5)
        return
      case 'j':
        event.preventDefault()
        seekByRef.current?.(-10)
        return
      case 'l':
        event.preventDefault()
        seekByRef.current?.(10)
        return
      case 'm':
        if (ambientVideoRef.current) {
          event.preventDefault()
          updateSettings(toggleVideoMute(ambientVideoRef.current))
        }
        return
      case 'c':
        event.preventDefault()
        toggleCaptionRef.current?.()
        return
      case 'p':
      case 'P':
        if (!event.shiftKey || !onPreviousRef.current) return
        event.preventDefault()
        onPreviousRef.current()
        return
      case 'n':
      case 'N':
        if (!event.shiftKey || !onNextRef.current) return
        event.preventDefault()
        onNextRef.current()
        return
      case 'i':
        event.preventDefault()
        toggleMiniplayerRef.current()
        return
      case 'Escape':
        event.preventDefault()
        closeDocumentPip()
    }
  }, [closeDocumentPip])

  const toggleDocumentPip = useCallback(async (): Promise<boolean> => {
    if (pipHandleRef.current) {
      closeDocumentPip()
      return true
    }
    const current = getPlayerSession()
    if (!canDocumentPip || !current.videoId || pipOpeningRef.current) return false
    pipOpeningRef.current = true
    const initialKind: DocumentPipKind = current.kind === 'short' ? 'short' : 'video'
    activePipKindRef.current = initialKind
    try {
      const handle = await openDocumentPipWindow({
        host: playerHost(),
        kind: initialKind,
        title: watch?.id === current.videoId && activeTitle
          ? activeTitle
          : (current.title ?? (initialKind === 'short' ? 'FTube Shorts' : 'FTube')),
        onClose: () => {
          pipHandleRef.current = undefined
          setInDocumentPip(false)
          completePipReturn()
        },
        onKeyDown: handlePipKeyDown,
      })
      if (!handle) {
        setDocumentPipActive(false)
        return false
      }
      const latest = getPlayerSession()
      if (!latest.videoId || !pipOpeningRef.current) {
        handle.close()
        return false
      }
      const nextKind: DocumentPipKind = latest.kind === 'short' ? 'short' : 'video'
      activePipKindRef.current = nextKind
      handle.setKind(nextKind)
      pipHandleRef.current = handle
      setInDocumentPip(true)
      setDocumentPipActive(true)
      return true
    } finally {
      pipOpeningRef.current = false
    }
  }, [canDocumentPip, closeDocumentPip, completePipReturn, handlePipKeyDown, watch?.id, activeTitle])

  const toggleDocumentPipRef = useRef(toggleDocumentPip)
  toggleDocumentPipRef.current = toggleDocumentPip
  const closeDocumentPipRef = useRef(closeDocumentPip)
  closeDocumentPipRef.current = closeDocumentPip

  useEffect(() => {
    registerDocumentPipController({
      request: () => toggleDocumentPipRef.current(),
      exit: () => closeDocumentPipRef.current(),
      syncStyles: () => pipHandleRef.current?.syncStyles(),
    })
    return () => registerDocumentPipController(null)
  }, [])

  const pipOnLeave = useSetting('pipOnLeave')
  useEffect(() => pipOnLeave ? startPipOnLeave() : undefined, [pipOnLeave])

  useEffect(() => {
    if (!session.videoId && (pipHandleRef.current || pipOpeningRef.current)) closeDocumentPip()
  }, [session.videoId, closeDocumentPip])

  useLayoutEffect(() => {
    const handle = pipHandleRef.current
    if (!inDocumentPip || !handle) return
    const nextKind: DocumentPipKind = isShort ? 'short' : 'video'
    if (activePipKindRef.current !== nextKind) {
      activePipKindRef.current = nextKind
      handle.setKind(nextKind)
    }
    handle.window.document.title = activeTitle ?? (isShort ? 'FTube Shorts' : 'FTube')
    handle.syncStyles()
  }, [inDocumentPip, isShort, activeTitle, session.videoId])

  useEffect(() => () => {
    pipOpeningRef.current = false
    setDocumentPipActive(false)
    pipHandleRef.current?.close()
    pipHandleRef.current = undefined
    returnPlayerFromPip()
  }, [])

  const next = count > 1 || pick
    ? () => {
      const target = playlist
        ? queueEntry(nextQueueIndex(current, count)) ?? autoplayPick
        : localPick ?? autoplayPick
      if (target) open(target)
    }
    : undefined

  // youtube.com's Shift+P steps back through a playlist only, and does nothing on its first entry or outside one
  const playlistPrevIndex = playlist ? previousQueueIndex(current, count) : undefined
  const previous = playlistPrevIndex !== undefined
    ? () => {
      const target = queueEntry(playlistPrevIndex)
      if (target) open(target)
    }
    : localPrevIndex !== undefined
      ? () => {
        const target = localQueue.items[localPrevIndex]
        if (target) open(target)
      }
      : undefined
  onNextRef.current = next
  onPreviousRef.current = previous

  return (
    <>
      <aside
        ref={asideRef}
        css={style}
        className={[(!docked || inDocumentPip) && 'hidden', compact && 'compact', drag && 'resizing', dragMove && 'moving'].filter(Boolean).join(' ') || undefined}
        data-miniplayer-aspect={docked ? aspect : undefined}
        data-collapsed={compact ? 'true' : undefined}
        data-resize-edge={drag?.edge}
        style={docked && !compact
          ? positionedRect
            ? {
                left: `${positionedRect.left}px`,
                top: `${positionedRect.top}px`,
                right: 'auto',
                bottom: 'auto',
                width: `${positionedRect.width}px`,
              }
            : { width: `${renderedWidth}px` }
          : undefined}
        aria-label='Miniplayer'
        aria-hidden={!docked || inDocumentPip}
        onPointerDown={startMoveDrag}
      >
        <div className='dock-slot' ref={registerPlayerDock} />
        {docked
          ? (
            <>
              <div className='dock-meta' ref={metaRef}>
                <div className='dock-text'>
                  <Link
                    className='dock-title'
                    draggable={false}
                    href={expandHref}
                    onClick={() => setMobileSearchOpen(false)}
                  >
                    {activeTitle ?? 'Now playing'}
                  </Link>
                  {/* youtube.com names the playlist and the place in it where it would name the channel */}
                  {playlist || localQueue.currentIndex >= 0 || watch?.channel?.name || session.channelName
                    ? (
                      <div className='dock-byline'>
                        <span className='dock-name'>
                          {playlist
                            ? playlist.title ?? 'Playlist'
                            : localQueue.currentIndex >= 0
                              ? 'Queue'
                              : watch?.channel?.name ?? session.channelName}
                        </span>
                        {playlist && count > 0
                          ? <span className='dock-index'>{(playlist.offset ?? 0) + current + 1} / {playlist.total ?? count}</span>
                          : !playlist && localQueue.currentIndex >= 0
                            ? <span className='dock-index'>{localQueue.currentIndex + 1} / {localQueue.items.length}</span>
                            : undefined}
                      </div>
                    )
                    : undefined}
                </div>
                {!compact && !isShort && session.clip && watch?.isLive !== true
                  ? (
                    <button
                      type='button'
                      className='dock-clip-exit'
                      title='Watch full video'
                      onPointerDown={(event: PointerEvent) => event.stopPropagation()}
                      onClick={() => exitClipMode()}
                    >
                      Watch full video
                    </button>
                  )
                  : undefined}
                {!compact
                  ? (
                    <button
                      type='button'
                      className='dock-move'
                      aria-label='Move miniplayer'
                      title='Drag to move miniplayer (double-click to reset)'
                      onDoubleClick={resetMiniplayerPosition}
                      onKeyDown={onMoveKeyDown}
                    >
                      <GripHorizontal size={16} strokeWidth={1.75} />
                    </button>
                  )
                  : undefined}
              </div>
              {compact
                ? (
                  <div
                    className='compact-actions'
                    onPointerDown={(event: PointerEvent) => {
                      // Blurring Search would dismiss the keyboard and move the button between press and release.
                      if (document.activeElement?.matches('header input[name="search_query"]')) event.preventDefault()
                    }}
                  >
                    <button
                      type='button'
                      className='compact-button'
                      aria-label={videoPaused ? 'Play' : 'Pause'}
                      title={videoPaused ? 'Play' : 'Pause'}
                      onClick={() => togglePlayRef.current?.()}
                    >
                      {videoPaused ? <Play size={18} strokeWidth={1.75} /> : <Pause size={18} strokeWidth={1.75} />}
                    </button>
                    <button
                      type='button'
                      className='compact-button'
                      aria-label='Expand'
                      title='Expand'
                      onClick={toggleMiniplayer}
                    >
                      <Maximize2 size={16} strokeWidth={1.75} />
                    </button>
                    <button
                      type='button'
                      className='compact-button'
                      aria-label='Close miniplayer'
                      title='Close miniplayer'
                      onClick={() => closePlayer()}
                    >
                      <X size={22} strokeWidth={1.75} />
                    </button>
                  </div>
                )
                : (
                  <>
                    <div
                      className='resize-handle resize-left'
                      data-resize='left'
                      aria-hidden='true'
                      onPointerDown={startResize('left')}
                      onClick={stopHandleClick}
                      onDoubleClick={resetMiniplayerWidth}
                    />
                    <div
                      className='resize-handle resize-right'
                      data-resize='right'
                      aria-hidden='true'
                      onPointerDown={startResize('right')}
                      onClick={stopHandleClick}
                      onDoubleClick={resetMiniplayerWidth}
                    />
                    <div
                      className='resize-handle resize-top'
                      data-resize='top'
                      aria-hidden='true'
                      onPointerDown={startResize('top')}
                      onClick={stopHandleClick}
                      onDoubleClick={resetMiniplayerWidth}
                    />
                    <div
                      className='resize-handle resize-bottom'
                      data-resize='bottom'
                      aria-hidden='true'
                      onPointerDown={startResize('bottom')}
                      onClick={stopHandleClick}
                      onDoubleClick={resetMiniplayerWidth}
                    />
                    <div
                      className='resize-handle resize-corner'
                      data-resize='top-left'
                      role='separator'
                      aria-label='Resize miniplayer'
                      aria-orientation='horizontal'
                      aria-valuemin={bounds.min}
                      aria-valuemax={bounds.max}
                      aria-valuenow={renderedWidth}
                      aria-valuetext={`${renderedWidth}px`}
                      tabIndex={0}
                      title='Drag to resize miniplayer (double-click to reset)'
                      onPointerDown={startResize('top-left')}
                      onClick={stopHandleClick}
                      onDoubleClick={resetMiniplayerWidth}
                      onKeyDown={onCornerKeyDown}
                    />
                    <div
                      className='resize-handle resize-bottom-right'
                      data-resize='bottom-right'
                      aria-hidden='true'
                      onPointerDown={startResize('bottom-right')}
                      onClick={stopHandleClick}
                      onDoubleClick={resetMiniplayerWidth}
                    />
                  </>
                )}
            </>
          )
          : undefined}
      </aside>
      {createPortal(
        session.videoId
          ? (
            <>
              <AmbientGlow
                video={ambientVideo}
                enabled={ambientMode}
                fullscreen={fullscreen}
                docked={docked || inDocumentPip}
              />
              <PlayerFrame
                aspect={aspect}
                fullscreenTheater={session.theater === 'fullscreen' && !docked && !inDocumentPip && !isShort}
                onFullscreenChange={setFullscreen}
                details={{
                  videoId: session.videoId,
                  list: session.list,
                  title: activeTitle,
                  likeStatus: watch?.likeStatus,
                  likeCountText: watch?.likeCountText,
                  channelId: watch?.channel?.id,
                  conversation: conversationOf(watch),
                  commentsHidden: watch?.commentsHidden === true,
                  commentCountText: watch?.commentCountText,
                  videos: suggestions,
                  topics: watch?.id === session.videoId ? watch.relatedChips : undefined,
                  onOpen: open,
                  chapters: effectiveChapters,
                  chapter: session.chapter,
                  panel: session.panel,
                  transcript: watch?.transcriptPanel ?? undefined,
                  description: watch ? descriptionOf(watch) : undefined,
                }}
              >
                <VideoPlayer
                  key={`player:${session.videoId}`}
                  videoId={session.videoId}
                  playerParams={session.playerParams}
                  list={session.list}
                  title={activeTitle}
                  poster={session.poster}
                  channelName={watch?.channel?.name ?? session.channelName ?? undefined}
                  channelId={watch?.channel?.id ?? undefined}
                  channelAvatar={watch?.channel?.avatar ?? undefined}
                  isLiveHint={watch?.isLive === true}
                  offer={watch?.offerText}
                  startAt={session.startAt}
                  clip={isShort ? undefined : session.clip}
                  clipSuspended={Boolean(session.clipSuspended)}
                  onExitClip={exitClipMode}
                  defaultLoop={isShort ? (!shortsAutoplay || !hasNextShort) : false}
                  docked={docked}
                  claimed={Boolean(session.claimed)}
                  compactDock={compact ? asideRef.current : undefined}
                  isShort={isShort}
                  onStepShort={isShort && (docked || inDocumentPip) ? (delta: ShortsWheelStep) => stepShortRef.current(delta) : undefined}
                  canDocumentPip={canDocumentPip}
                  inDocumentPip={inDocumentPip}
                  onToggleDocumentPip={canDocumentPip ? () => { void toggleDocumentPip() } : undefined}
                  theater={session.theater}
                  onTheater={() => setTheater(nextTheaterMode(session.theater))}
                  onMiniplayer={toggleMiniplayer}
                  ambientMode={ambientMode}
                  onAmbientMode={() => updateSettings({ ambientMode: !ambientMode })}
                  annotations={annotations}
                  onAnnotations={() => updateSettings({ annotations: !annotations })}
                  timedComments={timedComments}
                  onTimedComments={() => updateSettings({ timedComments: !timedComments })}
                  commentsHidden={watch?.commentsHidden === true}
                  onVideoElement={setAmbientVideo}
                  togglePlayRef={togglePlayRef}
                  toggleCaptionRef={toggleCaptionRef}
                  seekByRef={seekByRef}
                  chapters={effectiveChapters}
                  heatmap={watch?.heatmap}
                  segments={segments}
                  teasers={watch?.cardTeasers}
                  cardsAvatar={watch?.channelCard?.avatar}
                  upNext={isShort
                    ? {
                        autoplay: shortsAutoplay,
                        onAutoplay: (value: boolean) => updateSettings({ shortsAutoplay: value }),
                        queued: () => getSettings().shortsAutoplay && hasNextShortRef.current,
                        pick: undefined,
                        suggestions: [],
                        onNext: hasNextShort ? () => stepShortRef.current(1) : undefined,
                        onPrevious: hasPreviousShort ? () => stepShortRef.current(-1) : undefined,
                        onOpen: open,
                      }
                    : {
                        autoplay,
                        onAutoplay: (value: boolean) => updateSettings({ autoplay: value }),
                        queued,
                        pick,
                        suggestions,
                        onNext: next,
                        onPrevious: previous,
                        onOpen: open,
                      }}
                />
              </PlayerFrame>
            </>
          )
          : null,
        playerHost(),
      )}
    </>
  )
}

export default PersistentPlayer
