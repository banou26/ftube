import type { AmbientArea, AmbientFillMode, AmbientPlacement, WatchAmbientSurfaceState } from './ambient-options'

import {
  AMBIENT_BARS_FILTER_DEFAULT,
  AMBIENT_BARS_FILTER_VIVID,
  AMBIENT_SAMPLE_HEIGHT,
  AMBIENT_SAMPLE_WIDTH,
  supportsCanvasFilter,
} from '@banou/media-player/ambient'
import { css } from '@emotion/react'
import { useEffect, useRef, useState } from 'preact/hooks'

import { useSetting } from '../settings'
import {
  ambientBarOpacity,
  ambientOpacity,
  coerceAmbientArea,
  coerceAmbientFillMode,
  coerceAmbientSpread,
  computeAmbientGlowVars,
  formatAmbientFilter,
  resolveWatchAmbientSurface,
} from './ambient-options'
import { paintAmbientVideo } from './ambient-video'

/**
 * Returns true once the Watch player has scrolled past half its own height above the visible header bottom.
 */
export const isWatchAmbientScrolledPastHalf = ({
  playerTop,
  playerHeight,
  headerBottom = 0,
}: {
  playerTop: number
  playerHeight: number
  headerBottom?: number
}): boolean => {
  if (!Number.isFinite(playerTop) || !Number.isFinite(playerHeight) || playerHeight <= 0) return false
  const safeHeaderBottom = Number.isFinite(headerBottom) && headerBottom > 0 ? headerBottom : 0
  return (safeHeaderBottom - playerTop) >= playerHeight / 2
}

let watchAmbientStage: HTMLElement | null = null
let watchScrollSuppressed = false
const watchScrollListeners = new Set<(suppressed: boolean) => void>()

const setWatchScrollSuppressed = (next: boolean) => {
  if (watchScrollSuppressed === next) return
  watchScrollSuppressed = next
  for (const listener of watchScrollListeners) listener(next)
}

const measureWatchScrollSuppressed = (): boolean => {
  const stage = watchAmbientStage
  if (!stage || !stage.isConnected) return false
  // A sticky frame follows the header. Its original slot still tracks how far the page has scrolled.
  const target = stage.hasAttribute('data-sticky-player') ? stage : stage.querySelector<HTMLElement>('[data-player-root]') ?? stage
  const rect = target.getBoundingClientRect()
  const header = document.querySelector<HTMLElement>('header')
  const headerBottom = header ? Math.max(0, header.getBoundingClientRect().bottom) : 0
  return isWatchAmbientScrolledPastHalf({
    playerTop: rect.top,
    playerHeight: rect.height,
    headerBottom,
  })
}

let stopWatchScrollTracking: (() => void) | undefined

const syncWatchScrollTracking = () => {
  stopWatchScrollTracking?.()
  stopWatchScrollTracking = undefined
  if (typeof window === 'undefined' || !watchAmbientStage || watchScrollListeners.size === 0) {
    setWatchScrollSuppressed(false)
    return
  }
  const stage = watchAmbientStage
  let rafId = 0
  const sync = () => {
    rafId = 0
    setWatchScrollSuppressed(measureWatchScrollSuppressed())
  }
  const scheduleSync = () => {
    if (rafId !== 0) return
    rafId = requestAnimationFrame(sync)
  }
  sync()
  const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(scheduleSync) : undefined
  observer?.observe(stage)
  window.addEventListener('scroll', scheduleSync, { passive: true })
  window.addEventListener('resize', scheduleSync, { passive: true })
  stopWatchScrollTracking = () => {
    if (rafId !== 0) cancelAnimationFrame(rafId)
    observer?.disconnect()
    window.removeEventListener('scroll', scheduleSync)
    window.removeEventListener('resize', scheduleSync)
  }
}

/** Registers the active Watch player stage so full-page ambient lighting fades out past half-player scroll. */
export const registerWatchAmbientStage = (stage: HTMLElement | null): (() => void) => {
  watchAmbientStage = stage
  syncWatchScrollTracking()
  return () => {
    if (watchAmbientStage !== stage) return
    watchAmbientStage = null
    syncWatchScrollTracking()
  }
}

/** Subscribes to whether the Watch player has scrolled past half its height when watch scroll tracking is enabled. */
export const useWatchAmbientScrollSuppressed = (active: boolean): boolean => {
  const [suppressed, setSuppressed] = useState(false)

  useEffect(() => {
    if (!active) {
      setSuppressed(false)
      return
    }
    const onChange = (next: boolean) => setSuppressed(next)
    watchScrollListeners.add(onChange)
    syncWatchScrollTracking()
    setSuppressed(watchScrollSuppressed)
    return () => {
      watchScrollListeners.delete(onChange)
      syncWatchScrollTracking()
    }
  }, [active])

  return active ? suppressed : false
}

const clearCanvas = (canvas: HTMLCanvasElement | null) => {
  const ctx = canvas?.getContext('2d')
  if (ctx && canvas) ctx.clearRect(0, 0, canvas.width, canvas.height)
}

const glowStyle = css`
  position: var(--ambient-position, absolute);
  top: var(--ambient-top, -4.8rem);
  right: var(--ambient-right, -6.4rem);
  bottom: var(--ambient-bottom, -11.2rem);
  left: var(--ambient-left, -6.4rem);
  z-index: -1;
  overflow: hidden;
  pointer-events: none;
  opacity: calc(var(--ambient-opacity, 0) * var(--ambient-theme-scale, 1));
  transition: opacity 0.2s ease;
  mask-image: var(--ambient-mask, none);
  mask-composite: intersect;
  -webkit-mask-image: var(--ambient-mask, none);
  -webkit-mask-composite: source-in;

  /* Extend the canvas by the blur bleed on every edge so CSS and baked blurs sample mirrored edge colors instead of transparent borders. */
  canvas {
    position: absolute;
    top: calc(-1 * var(--ambient-bleed, 22.8rem));
    left: calc(-1 * var(--ambient-bleed, 22.8rem));
    display: block;
    width: calc(100% + 2 * var(--ambient-bleed, 22.8rem));
    height: calc(100% + 2 * var(--ambient-bleed, 22.8rem));
    filter: var(--ambient-filter, blur(7.6rem) saturate(1.65) brightness(1.08));
    transform: translateZ(0);
  }

  @media (prefers-reduced-motion: reduce) {
    transition: none;
  }
`

const BARS_MASK = 'linear-gradient(90deg, rgba(0, 0, 0, 0.88) 0%, rgba(0, 0, 0, 1) 10%, rgba(0, 0, 0, 1) 90%, rgba(0, 0, 0, 0.88) 100%)'

// Drawn behind <video> without z-index so transparent object-fit: contain pillarbox/letterbox areas show the video's colors while player controls keep stacking above <video>.
const barsStyle = css`
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  transition: opacity 0.2s ease;
  mask-image: var(--ambient-mask, none);
  -webkit-mask-image: var(--ambient-mask, none);

  canvas {
    position: absolute;
    top: -4rem;
    left: -4rem;
    display: block;
    width: calc(100% + 8rem);
    height: calc(100% + 8rem);
    filter: var(--ambient-bars-filter, ${formatAmbientFilter(AMBIENT_BARS_FILTER_DEFAULT)});
    transform: translateZ(0);
  }

  @media (prefers-reduced-motion: reduce) {
    transition: none;
  }
`

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false

/** Tracks the OS `prefers-reduced-motion: reduce` media query. */
export const useReducedMotion = () => {
  const [reducedMotion, setReducedMotion] = useState(prefersReducedMotion)

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const sync = () => setReducedMotion(query.matches)
    sync()
    query.addEventListener('change', sync)
    return () => query.removeEventListener('change', sync)
  }, [])

  return reducedMotion
}

/** Returns whether full-page ambient mode is active for the current motion and ambient settings. */
export const useFullPageAmbientActive = (
  ambientModeOverride?: boolean,
  options?: { respectWatchScroll?: boolean },
) => {
  const settingMode = useSetting('ambientMode')
  const ambientArea = useSetting('ambientArea')
  const reducedMotion = useReducedMotion()
  const baseActive = (ambientModeOverride ?? settingMode) && ambientArea === 'full-page' && !reducedMotion
  const scrollSuppressed = useWatchAmbientScrollSuppressed(Boolean(options?.respectWatchScroll && baseActive))
  return baseActive && !scrollSuppressed
}

/** Resolves Watch player bar suppression and seamless stage transparency from live settings and playback state. */
export const useWatchAmbientSurface = ({
  ambientMode,
  docked,
  inDocumentPip,
  fullscreen,
  hasFrame,
  blocked,
}: {
  ambientMode: boolean
  docked: boolean
  inDocumentPip: boolean
  fullscreen: boolean
  hasFrame: boolean
  blocked: boolean
}): WatchAmbientSurfaceState => {
  const ambientArea = useSetting('ambientArea')
  const reducedMotion = useReducedMotion()
  const scrollSuppressed = useWatchAmbientScrollSuppressed(
    ambientMode && ambientArea === 'full-page' && !docked && !inDocumentPip && !fullscreen && !reducedMotion,
  )
  return resolveWatchAmbientSurface({
    ambientMode,
    ambientArea,
    docked,
    inDocumentPip,
    fullscreen,
    reducedMotion,
    scrollSuppressed,
    hasFrame,
    blocked,
  })
}

/** Soft blurred color glow behind the watch or shorts player, sampled from the video element. */
export const AmbientGlow = (
  { video, enabled, fullscreen, docked, placement = 'watch', area, spread, fillMode }: {
    video: HTMLVideoElement | null
    enabled: boolean
    fullscreen: boolean
    docked: boolean
    placement?: AmbientPlacement
    area?: AmbientArea
    spread?: number
    fillMode?: AmbientFillMode
  },
) => {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const reducedMotion = useReducedMotion()
  const settingArea = useSetting('ambientArea')
  const settingSpread = useSetting('ambientSpread')
  const settingFillMode = useSetting('ambientFillMode')
  const resolvedArea = area !== undefined ? coerceAmbientArea(area) : settingArea
  const resolvedSpread = spread !== undefined ? coerceAmbientSpread(spread) : settingSpread
  const resolvedFillMode = fillMode !== undefined ? coerceAmbientFillMode(fillMode) : settingFillMode
  const vars = computeAmbientGlowVars(resolvedArea, resolvedSpread, resolvedFillMode, placement)
  const baseOpacity = ambientOpacity({ enabled, fullscreen, docked, reducedMotion })
  const watchScrollSuppressed = useWatchAmbientScrollSuppressed(
    placement === 'watch' && resolvedArea === 'full-page' && baseOpacity > 0,
  )
  const opacity = baseOpacity > 0 && !watchScrollSuppressed ? Math.min(0.95, baseOpacity * vars.opacityScale) : 0
  const active = opacity > 0
  const bakesFilter = supportsCanvasFilter()

  useEffect(() => {
    clearCanvas(canvasRef.current)
  }, [video])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!video) {
      clearCanvas(canvas)
      return
    }
    if (!active || !canvas) return
    return paintAmbientVideo(video, canvas, 'glow', resolvedFillMode, vars.filterSpec, vars.mask, resolvedArea === 'full-page')
  }, [active, video, resolvedFillMode, resolvedArea, vars.filter, vars.mask])

  if (docked || fullscreen) return null

  return (
    <div
      css={glowStyle}
      data-ambient-glow=''
      data-active={active ? 'true' : 'false'}
      data-ambient-scroll-suppressed={watchScrollSuppressed ? 'true' : undefined}
      data-ambient-area={resolvedArea}
      data-ambient-spread={String(resolvedSpread)}
      data-ambient-fill-mode={resolvedFillMode}
      data-ambient-placement={placement}
      style={{
        '--ambient-opacity': String(opacity),
        '--ambient-position': vars.position,
        '--ambient-top': vars.top,
        '--ambient-right': vars.right,
        '--ambient-bottom': vars.bottom,
        '--ambient-left': vars.left,
        '--ambient-bleed': vars.bleed,
        '--ambient-mask': bakesFilter ? 'none' : vars.mask,
        '--ambient-filter': bakesFilter ? 'none' : vars.filter,
      }}
      aria-hidden='true'
    >
      <canvas ref={canvasRef} width={AMBIENT_SAMPLE_WIDTH} height={AMBIENT_SAMPLE_HEIGHT} />
    </div>
  )
}

/**
 * Blurred video-colored backdrop painted inside the watch player surface behind `<video>`,
 * coloring any left/right or top/bottom matte bars with a smooth gradient of the video.
 */
export const AmbientBars = (
  { video, enabled, fullscreen, docked, hasFrame, blocked, fullPage = false, allowFullscreen = false, fillMode }: {
    video: HTMLVideoElement | null
    enabled: boolean
    fullscreen: boolean
    docked: boolean
    hasFrame: boolean
    blocked: boolean
    fullPage?: boolean
    allowFullscreen?: boolean
    fillMode?: AmbientFillMode
  },
) => {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const reducedMotion = useReducedMotion()
  const settingFillMode = useSetting('ambientFillMode')
  const resolvedFillMode = fillMode !== undefined ? coerceAmbientFillMode(fillMode) : settingFillMode
  const opacity = ambientBarOpacity({ enabled, fullscreen, docked, reducedMotion, hasFrame, blocked, fullPage, allowFullscreen })
  const active = opacity > 0
  const filter = resolvedFillMode === 'vivid' ? AMBIENT_BARS_FILTER_VIVID : AMBIENT_BARS_FILTER_DEFAULT

  useEffect(() => {
    clearCanvas(canvasRef.current)
  }, [video])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!video) {
      clearCanvas(canvas)
      return
    }
    if (!active || !canvas) return
    return paintAmbientVideo(video, canvas, 'bars', resolvedFillMode, filter, BARS_MASK)
  }, [active, video, resolvedFillMode, filter])

  if (docked || (fullscreen && !allowFullscreen)) return null

  return (
    <div
      css={barsStyle}
      data-ambient-bars=''
      data-active={active ? 'true' : 'false'}
      data-ambient-fill-mode={resolvedFillMode}
      style={{
        opacity,
        '--ambient-bars-filter': supportsCanvasFilter() ? 'none' : formatAmbientFilter(filter),
        '--ambient-mask': supportsCanvasFilter() ? 'none' : BARS_MASK,
      }}
      aria-hidden='true'
    >
      <canvas ref={canvasRef} width={AMBIENT_SAMPLE_WIDTH} height={AMBIENT_SAMPLE_HEIGHT} />
    </div>
  )
}
