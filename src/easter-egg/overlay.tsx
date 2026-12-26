import type { TargetedEvent } from 'preact'
import type { ArenaRenderer, EasterEggTarget } from './arena'

import { drawAmbientFrame } from '@banou/media-player/ambient'
import { css } from '@emotion/react'
import { ChevronDown, ChevronUp, Music, Pause, Play, RotateCcw, Shuffle, X } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Link, useLocation } from 'wouter'

import { createViewportArenaRenderer } from './arena'
import {
  applyEasterEggHeaderBeat,
  closeEasterEggOverlay,
  setEasterEggHeaderActive,
  useEasterEggOverlay,
} from './header-bridge'
import {
  activeTranscriptLines,
  beatAt,
  EASTER_EGG_TRACKS,
  findEasterEggTrack,
  formatTimecode,
  pickRandomTrackIndex,
  TURRET_MODULES,
} from './tracks'
import { useBackCloses } from '../components/ui/back-closes'
import { SeekKnob } from '../player/seek-knob'
import { getPlayerSession, playerHost } from '../player/session'
import VideoPlayer from '../player/video-player'
import { getSettings, holdVideoSettings, useSetting } from '../settings'

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'
const AMBIENT_SAMPLE_W = 32
const AMBIENT_SAMPLE_H = 18

const overlayStyle = css`
  position: fixed;
  inset: 0;
  z-index: var(--z-easter-egg, 900);
  pointer-events: none;
  --ee-accent: #ffad72;
  --ee-flash-color: #ffad72;
  --ee-flash-x: 50%;
  --ee-flash-y: 50%;

  .ee-ambient {
    position: fixed;
    inset: -8%;
    pointer-events: none;
    z-index: 0;
    opacity: 0;
    filter: blur(56px) saturate(1.65) brightness(1.05);
    transform: translateZ(0);
    transition: opacity 0.04s linear;
  }

  .ee-ambient-flash {
    position: fixed;
    inset: 0;
    pointer-events: none;
    z-index: 1;
    opacity: 0;
    background:
      radial-gradient(circle at var(--ee-flash-x) var(--ee-flash-y), color-mix(in srgb, var(--ee-flash-color) 42%, transparent), transparent 58%),
      radial-gradient(ellipse at 50% 50%, color-mix(in srgb, var(--ee-accent) 26%, transparent), transparent 72%);
  }

  .ee-ambient-canvas {
    width: 100%;
    height: 100%;
    display: block;
    opacity: 0.72;
  }

  .ee-fx {
    position: fixed;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
    z-index: 2;
  }

  .ee-caption-sky {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 7.4rem;
    height: 11.4rem;
    overflow: hidden;
    pointer-events: none;
    z-index: 3;
  }

  .ee-caption-pill {
    position: absolute;
    left: 0;
    white-space: nowrap;
    padding: 0.6rem 1.4rem;
    border-radius: 1.8rem;
    background: rgba(17, 20, 24, 0.9);
    color: #ffffff;
    font-size: 1.4rem;
    font-weight: 700;
    line-height: 1.9rem;
    box-shadow: 0 0.2rem 1rem rgba(0, 0, 0, 0.35);
  }

  .ee-fallback-tray {
    position: fixed;
    left: 50%;
    bottom: 8.6rem;
    transform: translateX(-50%);
    z-index: 3;
    display: grid;
    grid-template-columns: repeat(6, minmax(6.4rem, 9.2rem));
    gap: 0.8rem;
    padding: 0.8rem;
    border: 1px solid var(--border);
    border-radius: 1.2rem;
    background: color-mix(in srgb, var(--bg-base) 88%, transparent);
    backdrop-filter: blur(10px);
    pointer-events: auto;
  }

  .ee-fallback-card {
    position: relative;
    aspect-ratio: 16 / 10;
    border-radius: 0.8rem;
    border: 1px solid color-mix(in srgb, var(--ink) 35%, var(--border));
    background: color-mix(in srgb, var(--ink) 12%, var(--bg-subtle));
    display: flex;
    align-items: flex-end;
    justify-content: center;
    padding: 0.4rem;
  }

  .ee-fallback-anchor {
    position: absolute;
    inset: 0;
  }

  .ee-fallback-name {
    position: relative;
    font-size: 1rem;
    font-weight: 600;
    color: var(--text-primary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .ee-dock {
    position: fixed;
    right: 1.6rem;
    bottom: 1.6rem;
    z-index: 4;
    width: min(44rem, calc(100vw - 3.2rem));
    border: 1px solid var(--border-strong, var(--border));
    border-radius: 1.4rem;
    background: color-mix(in srgb, var(--bg-elevated, var(--bg-base)) 94%, transparent);
    backdrop-filter: blur(14px);
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.32);
    color: var(--text-primary);
    overflow: hidden;
    pointer-events: auto;
  }

  .ee-dock-screen {
    position: relative;
    width: 100%;
    aspect-ratio: 16 / 9;
    background: #000000;
    overflow: hidden;
  }

  .ee-dock[data-dock-expanded='false'] .ee-dock-screen {
    position: absolute;
    width: 1px;
    height: 1px;
    opacity: 0;
    pointer-events: none;
    overflow: hidden;
  }

  .ee-dock-offline {
    display: grid;
    place-items: center;
    width: 100%;
    height: 100%;
    padding: 1.2rem;
    color: #c9ced1;
    font-size: 1.25rem;
    text-align: center;
  }

  .ee-dock-bar {
    position: relative;
    height: 0.35rem;
    background: var(--border);
  }

  .ee-dock-fill {
    height: 100%;
    width: 0%;
    background: var(--seek-color);
  }

  .ee-dock-knob {
    position: absolute;
    top: 50%;
    left: 0%;
    transform: translate(-50%, -50%);
    pointer-events: none;
    line-height: 0;
  }

  .ee-dock-row {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    padding: 0.8rem 1rem;
  }

  .ee-dock-icon {
    flex: none;
    display: grid;
    place-items: center;
    width: 2.8rem;
    height: 2.8rem;
    border-radius: 0.8rem;
    background: var(--bg-subtle);
    border: 1px solid var(--border-subtle);
    color: var(--text-secondary);
  }

  .ee-dock-meta {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 0.1rem;
  }

  .ee-dock-select {
    width: 100%;
    min-width: 0;
    border: none;
    background: transparent;
    color: var(--text-primary);
    font: inherit;
    font-size: 1.3rem;
    font-weight: 600;
    cursor: pointer;
    padding: 0;
    text-overflow: ellipsis;
  }

  .ee-dock-sub {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    font-family: var(--font-mono);
    font-size: 1.1rem;
    color: var(--text-secondary);
    font-variant-numeric: tabular-nums;
  }

  .ee-dock-link {
    color: var(--accent);
    text-decoration: none;
    font-family: inherit;
    font-weight: 500;
  }

  .ee-dock-link:hover {
    text-decoration: underline;
  }

  .ee-dock-actions {
    flex: none;
    display: flex;
    align-items: center;
    gap: 0.35rem;
  }

  .ee-dock-btn {
    display: grid;
    place-items: center;
    width: 3.1rem;
    height: 3.1rem;
    padding: 0;
    border: 1px solid var(--border-subtle);
    border-radius: 50%;
    background: var(--bg-subtle);
    color: var(--text-primary);
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .ee-dock-btn:hover {
    background: var(--bg-hover);
  }

  .ee-dock-btn.primary {
    border-color: transparent;
    background: var(--bg-inverse);
    color: var(--text-inverse);
  }

  .ee-dock-btn.primary:hover {
    background: var(--bg-inverse-hover);
  }

  .ee-dock-msg {
    margin: 0;
    padding: 0 1rem 0.7rem;
    color: var(--text-secondary);
    font-size: 1.15rem;
  }

  @media (max-width: 640px) {
    .ee-fallback-tray {
      grid-template-columns: repeat(3, minmax(6.4rem, 1fr));
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .ee-ambient,
    .ee-ambient-flash {
      display: none;
    }
  }
`

const resolvedTrackIndex = (clipId?: string | null): number => {
  const matched = findEasterEggTrack(clipId)
  if (!matched) return pickRandomTrackIndex()
  const idx = EASTER_EGG_TRACKS.indexOf(matched)
  return idx >= 0 ? idx : 0
}

const cardAnchorOf = (card: HTMLElement): HTMLElement =>
  card.querySelector<HTMLElement>('.thumb, .thumb-wrap') ?? card

const isElementVisibleInViewport = (el: HTMLElement): boolean => {
  if (!el.isConnected) return false
  const rect = el.getBoundingClientRect()
  if (rect.width < 48 || rect.height < 36) return false
  return rect.bottom > 48 && rect.top < window.innerHeight && rect.right > 0 && rect.left < window.innerWidth
}

const compareDomOrder = (a: HTMLElement, b: HTMLElement): number => {
  if (a === b) return 0
  const pos = a.compareDocumentPosition(b)
  if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1
  if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1
  return 0
}

const collectVisibleTargetsFromSet = (
  visibleSet: Set<HTMLElement>,
  rootEl: HTMLElement | null,
): EasterEggTarget[] => {
  const candidates: HTMLElement[] = []
  for (const card of visibleSet) {
    if (!card.isConnected || rootEl?.contains(card)) {
      visibleSet.delete(card)
      continue
    }
    if (!isElementVisibleInViewport(cardAnchorOf(card))) continue
    candidates.push(card)
  }
  candidates.sort(compareDomOrder)
  return candidates.slice(0, TURRET_MODULES.length).map(card => ({ card, anchor: cardAnchorOf(card) }))
}

const collectCardsInNode = (node: Node): HTMLElement[] => {
  if (!(node instanceof HTMLElement)) return []
  const cards: HTMLElement[] = []
  if (node.matches('[data-kb-card="true"]')) cards.push(node)
  cards.push(...node.querySelectorAll<HTMLElement>('[data-kb-card="true"]'))
  return cards
}

const findVisiblePageCardTargets = (rootEl: HTMLElement | null): EasterEggTarget[] => {
  const candidates = document.querySelectorAll<HTMLElement>('[data-kb-card="true"]')
  const found: EasterEggTarget[] = []
  for (const card of candidates) {
    if (rootEl && rootEl.contains(card)) continue
    const anchor = cardAnchorOf(card)
    if (!isElementVisibleInViewport(anchor)) continue
    found.push({ card, anchor })
    if (found.length >= TURRET_MODULES.length) break
  }
  return found
}

const findFallbackTrayTargets = (tray: HTMLElement | null): EasterEggTarget[] => {
  if (!tray) return []
  const items = tray.querySelectorAll<HTMLElement>('.ee-fallback-card')
  return Array.from(items, (card) => ({
    card,
    anchor: card.querySelector<HTMLElement>('.ee-fallback-anchor') ?? card,
  }))
}

export const EasterEggStage = ({
  initialClipId,
  onClose,
}: {
  initialClipId?: string
  onClose: () => void
}) => {
  const [location] = useLocation()
  const seekHandle = useSetting('seekHandle')
  // each clip starts with this tab's sound
  useEffect(holdVideoSettings, [])

  const [trackIndex, setTrackIndex] = useState(() => resolvedTrackIndex(initialClipId))
  const [replayNonce, setReplayNonce] = useState(0)
  const [videoEl, setVideoEl] = useState<HTMLVideoElement | null>(null)
  const [fallbackOffline, setFallbackOffline] = useState(false)
  const [isPaused, setIsPaused] = useState(false)
  const [completed, setCompleted] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [hasPageCards, setHasPageCards] = useState(() => findVisiblePageCardTargets(null).length > 0)
  const [initialAudio, setInitialAudio] = useState(() => {
    const settings = getSettings()
    return { muted: settings.muted, volume: settings.volume }
  })

  const track = EASTER_EGG_TRACKS[trackIndex] ?? EASTER_EGG_TRACKS[0]!
  const limit = track.endAtSeconds ?? Infinity

  const rootRef = useRef<HTMLDivElement>(null)
  const trayRef = useRef<HTMLDivElement>(null)
  const dockRef = useRef<HTMLElement>(null)
  const ambientWrapRef = useRef<HTMLDivElement>(null)
  const ambientCanvasRef = useRef<HTMLCanvasElement>(null)
  const ambientFlashElRef = useRef<HTMLDivElement>(null)
  const fxCanvasRef = useRef<HTMLCanvasElement>(null)
  const captionSkyRef = useRef<HTMLDivElement>(null)
  const fillRef = useRef<HTMLDivElement>(null)
  const knobRef = useRef<HTMLSpanElement>(null)
  const timecodeRef = useRef<HTMLSpanElement>(null)

  const entryOriginRef = useRef(performance.now())
  const localOffsetRef = useRef(0)
  const localOriginRef = useRef(performance.now())
  const localPausedRef = useRef(false)
  const restartLoopRef = useRef<(() => void) | undefined>(undefined)
  const waitingRef = useRef(false)
  const completedRef = useRef(false)
  completedRef.current = completed

  const pausedBackgroundVideoRef = useRef<HTMLVideoElement | null>(null)
  const suppressBackgroundResumeRef = useRef(false)
  const visibleCardsRef = useRef<Set<HTMLElement>>(new Set())
  const scheduleRenderRef = useRef<(() => void) | undefined>(undefined)
  const lastBounceCountRef = useRef(0)
  const lastTargetKeyRef = useRef('')
  const targetCountRef = useRef(0)
  const targetCentersRef = useRef<{ x: number, y: number }[]>([])
  const ambientFlashActiveRef = useRef(false)
  const ambientFlashCountRef = useRef(0)

  const handleTrackSwitch = useCallback((nextIndex: number) => {
    const settings = getSettings()
    setInitialAudio({ muted: settings.muted, volume: settings.volume })
    setFallbackOffline(false)
    setCompleted(false)
    completedRef.current = false
    setIsPaused(false)
    setStatusMessage(null)
    waitingRef.current = false
    localOffsetRef.current = 0
    localOriginRef.current = performance.now()
    localPausedRef.current = false
    entryOriginRef.current = performance.now()
    lastBounceCountRef.current = 0
    ambientFlashActiveRef.current = false
    ambientFlashCountRef.current = 0
    rootRef.current?.setAttribute('data-ambient-flash-active', 'false')
    rootRef.current?.setAttribute('data-ambient-flash-count', '0')
    setVideoEl(null)
    setTrackIndex(nextIndex)
    setReplayNonce(n => n + 1)
  }, [])

  // Activate the dancing logo & `darude sandstorm` search override while open, pausing any background player cleanly.
  useLayoutEffect(() => {
    suppressBackgroundResumeRef.current = false
    setEasterEggHeaderActive(true)
    const host = playerHost()
    const pauseBackground = (video: HTMLVideoElement | null) => {
      if (!video || video.paused || video.ended) return
      pausedBackgroundVideoRef.current = video
      video.pause()
    }
    pauseBackground(host.querySelector('video'))
    const onHostPlay = (event: Event) => {
      if (event.target instanceof HTMLVideoElement) pauseBackground(event.target)
    }
    host.addEventListener('play', onHostPlay, true)
    return () => {
      host.removeEventListener('play', onHostPlay, true)
      setEasterEggHeaderActive(false)
      const suppressResume = suppressBackgroundResumeRef.current
      suppressBackgroundResumeRef.current = false
      const pausedBg = pausedBackgroundVideoRef.current
      pausedBackgroundVideoRef.current = null
      if (!pausedBg || suppressResume) return
      queueMicrotask(() => {
        if (!pausedBg.isConnected || pausedBg.ended) return
        const current = getPlayerSession()
        if (!current.videoId) return
        if (current.claimed || !getSettings().logoClosesMiniplayer) {
          void pausedBg.play().catch(() => {})
        }
      })
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (event.target instanceof HTMLElement && event.target.closest('select, input, textarea, [contenteditable="true"], [role="dialog"], [role="menu"], [role="listbox"], [data-popup]')) return
      if (document.querySelector('[role="dialog"][aria-modal="true"], [role="menu"], [data-popup]')) return
      event.preventDefault()
      setEasterEggHeaderActive(false)
      onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  useEffect(() => {
    const visibleSet = visibleCardsRef.current
    visibleSet.clear()

    if (typeof IntersectionObserver === 'undefined') {
      const syncFallback = () => {
        const next = findVisiblePageCardTargets(rootRef.current).length > 0
        setHasPageCards(prev => (prev === next ? prev : next))
      }
      syncFallback()
      window.addEventListener('resize', syncFallback)
      window.addEventListener('scroll', syncFallback, { passive: true })
      return () => {
        window.removeEventListener('resize', syncFallback)
        window.removeEventListener('scroll', syncFallback)
      }
    }

    const syncHasCards = () => {
      let next = false
      for (const card of visibleSet) {
        if (!card.isConnected || rootRef.current?.contains(card)) {
          visibleSet.delete(card)
          continue
        }
        if (isElementVisibleInViewport(cardAnchorOf(card))) {
          next = true
          break
        }
      }
      setHasPageCards(prev => (prev === next ? prev : next))
    }

    const io = new IntersectionObserver((entries) => {
      let changed = false
      for (const entry of entries) {
        const card = entry.target as HTMLElement
        if (!card.isConnected || rootRef.current?.contains(card)) {
          if (visibleSet.delete(card)) changed = true
          io.unobserve(card)
          continue
        }
        if (entry.isIntersecting) {
          if (!visibleSet.has(card)) {
            visibleSet.add(card)
            changed = true
          }
        } else if (visibleSet.delete(card)) {
          changed = true
        }
      }
      if (changed) {
        syncHasCards()
        scheduleRenderRef.current?.()
      }
    }, { threshold: 0 })

    const registerCard = (card: HTMLElement) => {
      if (rootRef.current?.contains(card)) return
      io.observe(card)
      if (isElementVisibleInViewport(cardAnchorOf(card))) visibleSet.add(card)
    }

    const unregisterCard = (card: HTMLElement) => {
      io.unobserve(card)
      visibleSet.delete(card)
    }

    for (const card of document.querySelectorAll<HTMLElement>('[data-kb-card="true"]')) {
      registerCard(card)
    }
    syncHasCards()

    const pageRoot = document.querySelector('main') ?? document.body
    const mutationObserver = typeof MutationObserver !== 'undefined'
      ? new MutationObserver((mutations) => {
        let touched = false
        for (const mutation of mutations) {
          for (const node of mutation.removedNodes) {
            for (const card of collectCardsInNode(node)) {
              unregisterCard(card)
              touched = true
            }
          }
          for (const node of mutation.addedNodes) {
            for (const card of collectCardsInNode(node)) {
              registerCard(card)
              touched = true
            }
          }
        }
        if (touched) {
          syncHasCards()
          scheduleRenderRef.current?.()
        }
      })
      : undefined
    mutationObserver?.observe(pageRoot, { childList: true, subtree: true })

    return () => {
      mutationObserver?.disconnect()
      io.disconnect()
      visibleSet.clear()
    }
  }, [location])

  const paintTranscript = useCallback((ms: number, reduced: boolean, activeTrackId: string) => {
    const sky = captionSkyRef.current
    if (!sky) return
    if (activeTrackId !== 'jvIKbEMdtXI' || completedRef.current) {
      if (sky.childElementCount > 0) sky.replaceChildren()
      return
    }
    const active = activeTranscriptLines(ms, track.transcript)
    const activeSet = new Set(active.map(item => String(item.index)))
    for (const child of Array.from(sky.children)) {
      const idx = (child as HTMLElement).dataset.line
      if (!idx || !activeSet.has(idx)) child.remove()
    }
    for (const item of active) {
      let pill = sky.querySelector<HTMLElement>(`[data-line="${item.index}"]`)
      if (!pill) {
        pill = document.createElement('span')
        pill.className = 'ee-caption-pill'
        pill.dataset.line = String(item.index)
        pill.textContent = item.text
        pill.style.top = `${item.lane * 3.8}rem`
        sky.append(pill)
      }
      const x = reduced
        ? Math.max(12, (sky.clientWidth - pill.offsetWidth) / 2)
        : sky.clientWidth - (sky.clientWidth + pill.offsetWidth) * item.progress
      pill.style.transform = `translateX(${x}px)`
    }
  }, [track.transcript])

  const finishPlayback = useCallback((pauseVideo = true) => {
    if (completedRef.current) return
    completedRef.current = true
    setCompleted(true)
    setIsPaused(true)
    localPausedRef.current = true
    if (pauseVideo && videoEl && !videoEl.paused) videoEl.pause()
    setStatusMessage('Playback finished.')
    applyEasterEggHeaderBeat(0, false)
    if (ambientWrapRef.current) ambientWrapRef.current.style.opacity = '0'
    if (ambientFlashElRef.current) ambientFlashElRef.current.style.opacity = '0'
    ambientFlashActiveRef.current = false
    rootRef.current?.setAttribute('data-ambient-flash-active', 'false')
    captionSkyRef.current?.replaceChildren()
  }, [videoEl])

  const handleFatalError = useCallback((_code: number, _message: string) => {
    setFallbackOffline(true)
    setCompleted(false)
    completedRef.current = false
    setIsPaused(false)
    waitingRef.current = false
    localOffsetRef.current = 0
    localOriginRef.current = performance.now()
    localPausedRef.current = false
    entryOriginRef.current = performance.now()
    lastBounceCountRef.current = 0
    setStatusMessage('Video unavailable right now; playing animation.')
  }, [])

  const onClipChange = (event: TargetedEvent<HTMLSelectElement>) => {
    const idx = Number(event.currentTarget.value)
    if (!Number.isInteger(idx) || idx < 0 || idx >= EASTER_EGG_TRACKS.length) return
    handleTrackSwitch(idx)
  }

  const toggleTransport = () => {
    if (completedRef.current) {
      handleTrackSwitch(trackIndex)
      return
    }
    if (fallbackOffline || !videoEl) {
      const now = performance.now()
      if (localPausedRef.current) {
        localOriginRef.current = now
        localPausedRef.current = false
        setIsPaused(false)
        restartLoopRef.current?.()
      } else {
        localOffsetRef.current += (now - localOriginRef.current) / 1000
        localPausedRef.current = true
        setIsPaused(true)
      }
      return
    }
    if (videoEl.paused) {
      void videoEl.play().catch(() => {
        setStatusMessage('Press Play in the video monitor to start.')
      })
    } else {
      videoEl.pause()
    }
  }

  useEffect(() => {
    const fxCanvas = fxCanvasRef.current
    if (!fxCanvas) return

    const reducedMedia = window.matchMedia(REDUCED_MOTION_QUERY)
    const renderer: ArenaRenderer = createViewportArenaRenderer({
      fxCanvas,
      getTargets: () => {
        const liveCards = typeof IntersectionObserver !== 'undefined'
          ? collectVisibleTargetsFromSet(visibleCardsRef.current, rootRef.current)
          : findVisiblePageCardTargets(rootRef.current)
        if (liveCards.length > 0) return liveCards
        return findFallbackTrayTargets(trayRef.current)
      },
      getDockRect: () => dockRef.current?.getBoundingClientRect() ?? null,
      map: track.cueMap,
      kit: track.kit,
      isReducedMotion: () => reducedMedia.matches,
    })

    const readDuration = () => {
      const natural = !fallbackOffline && videoEl && Number.isFinite(videoEl.duration) && videoEl.duration > 0
        ? videoEl.duration
        : track.cueMap.duration / 1000
      return Math.min(limit, natural)
    }

    const readClock = () => {
      if (fallbackOffline) {
        return localOffsetRef.current + (localPausedRef.current ? 0 : (performance.now() - localOriginRef.current) / 1000)
      }
      return videoEl?.currentTime ?? 0
    }

    let raf = 0
    lastTargetKeyRef.current = ''

    const syncAmbientBounce = (
      flash: number,
      flashX: number,
      flashY: number,
      flashColor: string,
      bounceCount: number,
      reduced: boolean,
      isDone: boolean,
    ) => {
      const active = !reduced && !isDone && flash > 0.01
      const flashEl = ambientFlashElRef.current
      const wrapEl = ambientWrapRef.current
      if (flashEl) {
        flashEl.style.setProperty('--ee-flash-color', flashColor)
        flashEl.style.setProperty('--ee-flash-x', `${Math.round(flashX)}px`)
        flashEl.style.setProperty('--ee-flash-y', `${Math.round(flashY)}px`)
        flashEl.style.opacity = active ? (0.32 * flash).toFixed(3) : '0'
      }
      if (wrapEl) {
        if (active && videoEl && videoEl.videoWidth > 0 && ambientCanvasRef.current) {
          const ctx = ambientCanvasRef.current.getContext('2d')
          if (ctx) {
            try {
              drawAmbientFrame(
                ctx,
                videoEl,
                videoEl.videoWidth,
                videoEl.videoHeight,
                AMBIENT_SAMPLE_W,
                AMBIENT_SAMPLE_H,
                { x: 0, y: 0, width: AMBIENT_SAMPLE_W, height: AMBIENT_SAMPLE_H },
                undefined,
                'stretch',
                undefined,
                true,
              )
            } catch {
              // ignore unready video frames
            }
          }
          wrapEl.style.opacity = (0.34 * flash).toFixed(3)
        } else {
          wrapEl.style.opacity = '0'
        }
      }
      if (ambientFlashActiveRef.current !== active) {
        ambientFlashActiveRef.current = active
        rootRef.current?.setAttribute('data-ambient-flash-active', active ? 'true' : 'false')
      }
      if (bounceCount !== lastBounceCountRef.current) {
        lastBounceCountRef.current = bounceCount
        ambientFlashCountRef.current = bounceCount
        rootRef.current?.setAttribute('data-ambient-flash-count', String(bounceCount))
      }
    }

    const renderFrame = () => {
      const dur = readDuration()
      const rawT = readClock()
      const t = Math.max(0, Math.min(rawT, dur))
      const reduced = reducedMedia.matches
      const stopped = fallbackOffline ? localPausedRef.current : (videoEl ? videoEl.paused || waitingRef.current : true)
      const isDone = completedRef.current

      const pct = dur > 0 ? Math.min(100, (t / dur) * 100) : 0
      if (fillRef.current) fillRef.current.style.width = `${pct}%`
      if (knobRef.current) knobRef.current.style.left = `${pct}%`
      if (timecodeRef.current) timecodeRef.current.textContent = `${formatTimecode(t)} / ${formatTimecode(dur)}`

      if (!isDone && ((t >= limit && limit < Infinity && !videoEl?.seeking) || (fallbackOffline && t >= dur))) {
        const res = renderer.draw(dur, 99)
        syncAmbientBounce(0, res.flashX, res.flashY, res.flashColor, res.bounceCount, reduced, true)
        paintTranscript(t * 1000, reduced, track.id)
        finishPlayback(true)
        return
      }

      const entryElapsed = (performance.now() - entryOriginRef.current) / 1000
      const res = renderer.draw(t, reduced || isDone ? 99 : entryElapsed)
      const nextKey = res.targetCenters.map(c => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(';')
      if (nextKey !== lastTargetKeyRef.current) {
        lastTargetKeyRef.current = nextKey
        targetCountRef.current = res.targetCount
        targetCentersRef.current = res.targetCenters
        rootRef.current?.setAttribute('data-easter-egg-target-count', String(res.targetCount))
        rootRef.current?.setAttribute('data-easter-egg-target-centers', JSON.stringify(res.targetCenters))
      }

      const beat = beatAt(t * 1000, track.cueMap.beats)
      const animateChrome = !reduced && !isDone && !stopped
      applyEasterEggHeaderBeat(beat, animateChrome)
      syncAmbientBounce(
        stopped ? 0 : res.ambientFlash,
        res.flashX,
        res.flashY,
        res.flashColor,
        res.bounceCount,
        reduced,
        isDone,
      )
      paintTranscript(t * 1000, reduced, track.id)
    }

    const tick = () => {
      raf = 0
      renderFrame()
      const stopped = fallbackOffline
        ? localPausedRef.current
        : (!videoEl || videoEl.paused || videoEl.ended || waitingRef.current)
      if (!completedRef.current && !stopped) {
        raf = requestAnimationFrame(tick)
      }
    }

    const restartLoop = () => {
      cancelAnimationFrame(raf)
      raf = 0
      tick()
    }
    restartLoopRef.current = restartLoop

    const onLayoutShift = () => {
      renderFrame()
    }
    scheduleRenderRef.current = onLayoutShift

    const mutationObserver = typeof MutationObserver !== 'undefined'
      ? new MutationObserver(onLayoutShift)
      : undefined
    const resizeObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(onLayoutShift)
      : undefined
    const pageRoot = document.querySelector('.page') ?? document.body
    mutationObserver?.observe(pageRoot, { attributes: true, attributeFilter: ['class', 'style'] })
    if (pageRoot instanceof HTMLElement) resizeObserver?.observe(pageRoot)
    window.addEventListener('resize', onLayoutShift)
    window.addEventListener('scroll', onLayoutShift, { passive: true })
    reducedMedia.addEventListener('change', onLayoutShift)

    const cleanupBase = () => {
      cancelAnimationFrame(raf)
      restartLoopRef.current = undefined
      scheduleRenderRef.current = undefined
      mutationObserver?.disconnect()
      resizeObserver?.disconnect()
      window.removeEventListener('resize', onLayoutShift)
      window.removeEventListener('scroll', onLayoutShift)
      reducedMedia.removeEventListener('change', onLayoutShift)
      renderer.destroy()
      applyEasterEggHeaderBeat(0, false)
      captionSkyRef.current?.replaceChildren()
    }

    if (fallbackOffline) {
      restartLoop()
    } else if (videoEl) {
      const onPlay = () => {
        const pastCap = limit < Infinity && videoEl.currentTime >= limit - 0.1
        if (pastCap) videoEl.currentTime = 0
        if (pastCap || completedRef.current) {
          completedRef.current = false
          setCompleted(false)
          setStatusMessage(null)
        }
        setIsPaused(false)
        restartLoop()
      }
      const onPlaying = () => {
        waitingRef.current = false
        setStatusMessage(null)
        setIsPaused(false)
        restartLoop()
      }
      const onPause = () => {
        setIsPaused(true)
        restartLoop()
      }
      const onWaiting = () => {
        waitingRef.current = true
        restartLoop()
      }
      const onSeeking = () => {
        waitingRef.current = true
        if (completedRef.current && videoEl.currentTime < limit - 0.1) {
          completedRef.current = false
          setCompleted(false)
          setStatusMessage(null)
        }
        restartLoop()
      }
      const onSeeked = () => {
        waitingRef.current = false
        restartLoop()
      }
      const onTimeUpdate = () => {
        if (videoEl.paused || waitingRef.current || completedRef.current) renderFrame()
      }
      const onEnded = () => finishPlayback(false)

      videoEl.addEventListener('play', onPlay)
      videoEl.addEventListener('playing', onPlaying)
      videoEl.addEventListener('pause', onPause)
      videoEl.addEventListener('waiting', onWaiting)
      videoEl.addEventListener('seeking', onSeeking)
      videoEl.addEventListener('seeked', onSeeked)
      videoEl.addEventListener('timeupdate', onTimeUpdate)
      videoEl.addEventListener('loadedmetadata', renderFrame)
      videoEl.addEventListener('ended', onEnded)
      setIsPaused(videoEl.paused)
      restartLoop()

      return () => {
        videoEl.removeEventListener('play', onPlay)
        videoEl.removeEventListener('playing', onPlaying)
        videoEl.removeEventListener('pause', onPause)
        videoEl.removeEventListener('waiting', onWaiting)
        videoEl.removeEventListener('seeking', onSeeking)
        videoEl.removeEventListener('seeked', onSeeked)
        videoEl.removeEventListener('timeupdate', onTimeUpdate)
        videoEl.removeEventListener('loadedmetadata', renderFrame)
        videoEl.removeEventListener('ended', onEnded)
        cleanupBase()
      }
    } else {
      renderFrame()
    }

    return cleanupBase
  }, [track, videoEl, fallbackOffline, hasPageCards, limit, finishPlayback, paintTranscript, replayNonce])

  const closeOverlay = () => {
    setEasterEggHeaderActive(false)
    onClose()
  }

  return (
    <div
      ref={rootRef}
      css={overlayStyle}
      data-easter-egg-overlay='true'
      data-easter-egg-target-count={String(targetCountRef.current)}
      data-easter-egg-target-centers={JSON.stringify(targetCentersRef.current)}
      data-ambient-flash-active={ambientFlashActiveRef.current ? 'true' : 'false'}
      data-ambient-flash-count={String(ambientFlashCountRef.current)}
      style={{ '--ee-accent': track.kit.accent }}
    >
      <div ref={ambientWrapRef} className='ee-ambient' aria-hidden='true'>
        <canvas ref={ambientCanvasRef} className='ee-ambient-canvas' width={AMBIENT_SAMPLE_W} height={AMBIENT_SAMPLE_H} />
      </div>
      <div ref={ambientFlashElRef} className='ee-ambient-flash' data-easter-egg-ambient='true' aria-hidden='true' />
      <canvas ref={fxCanvasRef} className='ee-fx' aria-hidden='true' />
      <div ref={captionSkyRef} className='ee-caption-sky' data-easter-egg-transcript='true' aria-hidden='true' />

      {!hasPageCards
        ? (
          <div ref={trayRef} className='ee-fallback-tray' data-easter-egg-fallback-tray='true' aria-label='Turret channels'>
            {TURRET_MODULES.map(mod => (
              <div key={mod.name} className='ee-fallback-card' style={{ '--ink': mod.ink }}>
                <span className='ee-fallback-anchor' aria-hidden='true' />
                <span className='ee-fallback-name'>{mod.name}</span>
              </div>
            ))}
          </div>
        )
        : undefined}

      <aside
        ref={dockRef}
        className='ee-dock'
        data-easter-egg-dock='true'
        data-dock-expanded={expanded ? 'true' : 'false'}
        aria-label='Easter egg player'
      >
        <div className='ee-dock-screen'>
          {fallbackOffline
            ? (
              <div className='ee-dock-offline'>
                Playback unavailable in offline mode. Animation continues on timer.
              </div>
            )
            : (
              <VideoPlayer
                key={`ee:${track.id}:${replayNonce}`}
                videoId={track.id}
                title={track.name}
                onVideoElement={setVideoEl}
                embed={{
                  autoPlay: true,
                  muted: initialAudio.muted,
                  volume: initialAudio.volume,
                  chromeless: false,
                  showControls: true,
                  disableKeyboard: true,
                  allowFullscreen: false,
                  allowPip: false,
                  fit: 'contain',
                  background: 'black',
                  accentColor: 'red',
                  playsInline: true,
                  isolateSettings: true,
                  endAt: track.endAtSeconds,
                  onEndReached: () => finishPlayback(false),
                  onFatalError: handleFatalError,
                }}
              />
            )}
        </div>
        <div className='ee-dock-bar'>
          <div ref={fillRef} className='ee-dock-fill' />
          <span ref={knobRef} className='ee-dock-knob'>
            <SeekKnob handle={seekHandle} size={12} />
          </span>
        </div>
        <div className='ee-dock-row'>
          <span className='ee-dock-icon' aria-hidden='true'>
            <Music size={15} strokeWidth={1.75} />
          </span>
          <div className='ee-dock-meta'>
            <select
              className='ee-dock-select'
              aria-label='Select clip'
              value={String(trackIndex)}
              onChange={onClipChange}
            >
              {EASTER_EGG_TRACKS.map((item, idx) => (
                <option key={item.id} value={String(idx)}>
                  {item.name}
                </option>
              ))}
            </select>
            <div className='ee-dock-sub'>
              <span>{`${Math.round(track.cueMap.bpm)} BPM`}</span>
              <span ref={timecodeRef}>0:00 / {formatTimecode(limit < Infinity ? limit : track.cueMap.duration / 1000)}</span>
              <Link
                className='ee-dock-link'
                href={`/watch?v=${encodeURIComponent(track.id)}`}
                onClick={() => {
                  suppressBackgroundResumeRef.current = true
                  setEasterEggHeaderActive(false)
                  closeEasterEggOverlay()
                }}
              >
                Open
              </Link>
            </div>
          </div>
          <div className='ee-dock-actions'>
            <button
              type='button'
              className='ee-dock-btn'
              aria-label='Random clip'
              title='Random clip'
              onClick={() => handleTrackSwitch(pickRandomTrackIndex(trackIndex))}
            >
              <Shuffle size={15} strokeWidth={1.75} />
            </button>
            <button
              type='button'
              className='ee-dock-btn primary'
              aria-label={completed ? 'Replay' : isPaused ? 'Play' : 'Pause'}
              title={completed ? 'Replay' : isPaused ? 'Play' : 'Pause'}
              onClick={toggleTransport}
            >
              {completed ? <RotateCcw size={15} strokeWidth={1.75} /> : isPaused ? <Play size={15} strokeWidth={1.75} /> : <Pause size={15} strokeWidth={1.75} />}
            </button>
            <button
              type='button'
              className='ee-dock-btn'
              aria-label={expanded ? 'Collapse player' : 'Expand player'}
              aria-expanded={expanded}
              title={expanded ? 'Collapse player' : 'Expand player'}
              onClick={() => setExpanded(value => !value)}
            >
              {expanded ? <ChevronDown size={16} strokeWidth={1.75} /> : <ChevronUp size={16} strokeWidth={1.75} />}
            </button>
            <button
              type='button'
              className='ee-dock-btn'
              aria-label='Close'
              title='Close'
              onClick={closeOverlay}
            >
              <X size={16} strokeWidth={1.75} />
            </button>
          </div>
        </div>
        {statusMessage ? <p className='ee-dock-msg' role='status'>{statusMessage}</p> : undefined}
      </aside>
    </div>
  )
}

export const ConnectedEasterEggOverlay = () => {
  const { initialClipId } = useEasterEggOverlay()
  useBackCloses(true, closeEasterEggOverlay)
  return <EasterEggStage initialClipId={initialClipId} onClose={closeEasterEggOverlay} />
}

export default ConnectedEasterEggOverlay
