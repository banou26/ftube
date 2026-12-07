import type {
  AmbientArea,
  AmbientBarState,
  AmbientFillMode,
  AmbientFilter,
  AmbientPlacement,
  AmbientState,
  WatchAmbientSurfaceState,
} from './ambient-options'

import { css } from '@emotion/react'
import { useEffect, useRef, useState } from 'preact/hooks'

import { useSetting } from '../settings'
import {
  AMBIENT_BAR_OPACITY,
  AMBIENT_OPACITY,
  ambientBarOpacity,
  ambientOpacity,
  coerceAmbientArea,
  coerceAmbientFillMode,
  coerceAmbientSpread,
  computeAmbientGlowVars,
  formatAmbientFilter,
  resolveWatchAmbientSurface,
} from './ambient-options'

export {
  AMBIENT_BAR_OPACITY,
  AMBIENT_OPACITY,
  ambientBarOpacity,
  ambientOpacity,
  resolveWatchAmbientSurface,
}
export type { AmbientBarState, AmbientState, WatchAmbientSurfaceState }

export const AMBIENT_SAMPLE_WIDTH = 32
export const AMBIENT_SAMPLE_HEIGHT = 18
export const AMBIENT_GLOW_GRID_WIDTH = 8
export const AMBIENT_GLOW_GRID_HEIGHT = 5
/**
 * How often the video is read back. Reading every frame cost 78 ms a second (7.8%) of the main thread at 1080p in
 * Chrome 159 on the real GPU (Metal, APP-1212, 2026-12-01). The frames a software GPU dropped came from the CSS blur,
 * not from this rate: sampling at 10 Hz alone still dropped 66 to 74 of 751 (`computeAmbientBakedCanvas`).
 */
export const AMBIENT_INTERVAL_MS = 100
/** How often a baked glow repaints between two samples while it eases toward the newest one. */
export const AMBIENT_PAINT_INTERVAL_MS = 30
export const AMBIENT_BLEND_TAU_MS = 45
export const AMBIENT_MIN_BLEND_ALPHA = 0.2
export const AMBIENT_FULL_PAGE_BLEND_TAU_MS = 150
export const AMBIENT_FULL_PAGE_MIN_BLEND_ALPHA = 0.08
export const AMBIENT_SNAP_DT_MS = 250
/** Below this many 8-bit levels between the painted glow and the newest sample, the glow stops repainting. */
export const AMBIENT_SETTLED_LEVELS = 2
/** Consecutive readbacks required before tightening or relaxing symmetric bar crop so dark-edge jitter cannot chatter. */
export const AMBIENT_CROP_CONFIRM_READBACKS = 4
export const AMBIENT_CROP_RELAX_READBACKS = 2
/** The blur, in canvas pixels, a baked canvas is sized for: a few pixels keeps the stretched result free of banding. */
export const AMBIENT_BAKED_BLUR_PX = 4
export const AMBIENT_BARS_FILTER_DEFAULT: AmbientFilter = { blurRem: 3.8, saturate: 1.55, brightness: 0.92 }
export const AMBIENT_BARS_FILTER_VIVID: AmbientFilter = { blurRem: 3.8, saturate: 2.1, brightness: 1.02 }

// Settled playback polls CPU pixels at 200ms to catch scene cuts promptly; active motion already updates
// glowCanvas on the GPU every 100ms, so CPU readbacks only need to refresh crop/bars and settlement at 300ms.
const AMBIENT_READBACK_SETTLED_MS = 200
const AMBIENT_READBACK_ACTIVE_MS = 300

const BLACK_THRESHOLD = 28
const SIGNAL_THRESHOLD = 36
const MAX_CROP_FRACTION = 0.2
const EDGE_MARGIN_EPSILON = 0.05

export type AmbientCrop = {
  x: number
  y: number
  w: number
  h: number
}

export type AmbientCropState = {
  crop: AmbientCrop
  candidate?: AmbientCrop
  streak: number
}

/** Returns true when two symmetric bar crops have identical bounds. */
export const sameAmbientCrop = (a: AmbientCrop, b: AmbientCrop): boolean =>
  a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h

/** Returns true when the sampled frame contains any pixel brighter than the black-bar signal floor. */
export const hasAmbientFrameSignal = (
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
): boolean => {
  const safeWidth = Math.max(0, width)
  const safeHeight = Math.max(0, height)
  if (safeWidth === 0 || safeHeight === 0 || pixels.length < safeWidth * safeHeight * 4) return false
  const total = safeWidth * safeHeight * 4
  for (let i = 0; i < total; i += 4) {
    if (Math.max(pixels[i] ?? 0, pixels[i + 1] ?? 0, pixels[i + 2] ?? 0) > SIGNAL_THRESHOLD) return true
  }
  return false
}

/**
 * Stabilizes detected bar crops across readbacks so dark shadows hovering near `BLACK_THRESHOLD`
 * cannot flip mirrored edge strips up and down between samples.
 */
export const nextStabilizedAmbientCrop = (
  state: AmbientCropState,
  detected: AmbientCrop,
  options?: { instant?: boolean, hasSignal?: boolean },
): AmbientCropState => {
  if (options?.instant) return { crop: detected, candidate: undefined, streak: 0 }
  if (options?.hasSignal === false) return { crop: state.crop, candidate: undefined, streak: 0 }
  if (sameAmbientCrop(detected, state.crop)) return { crop: state.crop, candidate: undefined, streak: 0 }
  const streak = state.candidate && sameAmbientCrop(detected, state.candidate) ? state.streak + 1 : 1
  const relaxing = detected.w >= state.crop.w && detected.h >= state.crop.h && (detected.w > state.crop.w || detected.h > state.crop.h)
  const required = relaxing ? AMBIENT_CROP_RELAX_READBACKS : AMBIENT_CROP_CONFIRM_READBACKS
  if (streak >= required) return { crop: detected, candidate: undefined, streak: 0 }
  return { crop: state.crop, candidate: detected, streak }
}

export type AmbientVideoRect = {
  x: number
  y: number
  width: number
  height: number
}

export type AmbientDrawContext = {
  clearRect: (x: number, y: number, width: number, height: number) => void
  drawImage: (
    image: CanvasImageSource,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    dx: number,
    dy: number,
    dw: number,
    dh: number,
  ) => void
  save: () => void
  restore: () => void
  translate: (x: number, y: number) => void
  scale: (x: number, y: number) => void
  fillStyle?: string | CanvasGradient | CanvasPattern
  fillRect?: (x: number, y: number, width: number, height: number) => void
}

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
  const target = stage.querySelector<HTMLElement>('[data-player-root]') ?? stage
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

/**
 * Crops symmetric encoded black bars (for example 4:3 inside 16:9 or 21:9 letterbox)
 * while leaving asymmetric dark scenes and all-black frames untouched.
 */
export const detectSymmetricBarCrop = (
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
): AmbientCrop => {
  const safeWidth = Math.max(0, width)
  const safeHeight = Math.max(0, height)
  if (safeWidth === 0 || safeHeight === 0 || pixels.length < safeWidth * safeHeight * 4) {
    return { x: 0, y: 0, w: safeWidth, h: safeHeight }
  }

  const colDark = (x: number) => {
    for (let y = 0; y < safeHeight; y += 1) {
      const i = (y * safeWidth + x) * 4
      if (Math.max(pixels[i] ?? 0, pixels[i + 1] ?? 0, pixels[i + 2] ?? 0) > BLACK_THRESHOLD) return false
    }
    return true
  }

  const rowDark = (y: number) => {
    const rowOffset = y * safeWidth
    for (let x = 0; x < safeWidth; x += 1) {
      const i = (rowOffset + x) * 4
      if (Math.max(pixels[i] ?? 0, pixels[i + 1] ?? 0, pixels[i + 2] ?? 0) > BLACK_THRESHOLD) return false
    }
    return true
  }

  let left = 0
  while (left < safeWidth && colDark(left)) left += 1
  let right = 0
  while (right < safeWidth && colDark(safeWidth - 1 - right)) right += 1

  let top = 0
  while (top < safeHeight && rowDark(top)) top += 1
  let bottom = 0
  while (bottom < safeHeight && rowDark(safeHeight - 1 - bottom)) bottom += 1

  const colCrop = Math.min(left, right, Math.floor(safeWidth * MAX_CROP_FRACTION))
  const rowCrop = Math.min(top, bottom, Math.floor(safeHeight * MAX_CROP_FRACTION))
  const x = colCrop
  const y = rowCrop
  const w = safeWidth - colCrop * 2
  const h = safeHeight - rowCrop * 2
  if (w <= 0 || h <= 0) return { x: 0, y: 0, w: safeWidth, h: safeHeight }

  let hasSignal = false
  for (let py = y; py < y + h && !hasSignal; py += 1) {
    for (let px = x; px < x + w; px += 1) {
      const i = (py * safeWidth + px) * 4
      if (Math.max(pixels[i] ?? 0, pixels[i + 1] ?? 0, pixels[i + 2] ?? 0) > SIGNAL_THRESHOLD) {
        hasSignal = true
        break
      }
    }
  }
  return hasSignal ? { x, y, w, h } : { x: 0, y: 0, w: safeWidth, h: safeHeight }
}

/** Computes the `object-fit: contain` sub-rectangle of a video inside a container box. */
export const computeContainedVideoRect = (
  containerWidth: number,
  containerHeight: number,
  videoWidth: number,
  videoHeight: number,
): AmbientVideoRect => {
  const safeCW = Number.isFinite(containerWidth) && containerWidth > 0 ? containerWidth : 0
  const safeCH = Number.isFinite(containerHeight) && containerHeight > 0 ? containerHeight : 0
  if (
    safeCW === 0
    || safeCH === 0
    || !Number.isFinite(videoWidth)
    || !Number.isFinite(videoHeight)
    || videoWidth <= 0
    || videoHeight <= 0
  ) {
    return { x: 0, y: 0, width: safeCW, height: safeCH }
  }
  const containerAspect = safeCW / safeCH
  const videoAspect = videoWidth / videoHeight
  if (videoAspect > containerAspect) {
    const height = safeCW / videoAspect
    return { x: 0, y: (safeCH - height) / 2, width: safeCW, height }
  }
  const width = safeCH * videoAspect
  return { x: (safeCW - width) / 2, y: 0, width, height: safeCH }
}

/**
 * Draws the sampled frame at `videoRect` and mirror-extends outer ~8% strips and corner
 * patches out to every canvas border so edge colors sit flush against `<video>` without
 * dark blur borders or interior colors bleeding across letterbox/pillarbox margins.
 */
export const drawEdgeMatchedFrame = (
  ctx: AmbientDrawContext,
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  canvasWidth: number,
  canvasHeight: number,
  videoRect: AmbientVideoRect,
  crop?: AmbientCrop,
  clear = true,
) => {
  if (clear) ctx.clearRect(0, 0, canvasWidth, canvasHeight)
  if (
    canvasWidth <= 0
    || canvasHeight <= 0
    || sourceWidth <= 0
    || sourceHeight <= 0
    || videoRect.width <= 0
    || videoRect.height <= 0
  ) {
    return
  }

  const sx = crop ? Math.max(0, Math.min(sourceWidth, crop.x)) : 0
  const sy = crop ? Math.max(0, Math.min(sourceHeight, crop.y)) : 0
  const sw = crop ? Math.max(1, Math.min(sourceWidth - sx, crop.w)) : sourceWidth
  const sh = crop ? Math.max(1, Math.min(sourceHeight - sy, crop.h)) : sourceHeight
  const stripW = Math.max(2, Math.min(sw, Math.round(sw * 0.08)))
  const stripH = Math.max(2, Math.min(sh, Math.round(sh * 0.08)))

  const left = Math.max(0, Math.min(canvasWidth, videoRect.x))
  const top = Math.max(0, Math.min(canvasHeight, videoRect.y))
  const right = Math.max(left, Math.min(canvasWidth, videoRect.x + videoRect.width))
  const bottom = Math.max(top, Math.min(canvasHeight, videoRect.y + videoRect.height))
  const dw = right - left
  const dh = bottom - top
  const rw = Math.max(0, canvasWidth - right)
  const bh = Math.max(0, canvasHeight - bottom)

  if (dw > 0 && dh > 0) ctx.drawImage(source, sx, sy, sw, sh, left, top, dw, dh)

  if (left > EDGE_MARGIN_EPSILON && dh > 0) {
    ctx.save()
    ctx.translate(left, 0)
    ctx.scale(-1, 1)
    ctx.drawImage(source, sx, sy, stripW, sh, 0, top, left, dh)
    ctx.restore()
  }

  if (rw > EDGE_MARGIN_EPSILON && dh > 0) {
    ctx.save()
    ctx.translate(canvasWidth, 0)
    ctx.scale(-1, 1)
    ctx.drawImage(source, sx + sw - stripW, sy, stripW, sh, 0, top, rw, dh)
    ctx.restore()
  }

  if (top > EDGE_MARGIN_EPSILON && dw > 0) {
    ctx.save()
    ctx.translate(0, top)
    ctx.scale(1, -1)
    ctx.drawImage(source, sx, sy, sw, stripH, left, 0, dw, top)
    ctx.restore()
  }

  if (bh > EDGE_MARGIN_EPSILON && dw > 0) {
    ctx.save()
    ctx.translate(0, canvasHeight)
    ctx.scale(1, -1)
    ctx.drawImage(source, sx, sy + sh - stripH, sw, stripH, left, 0, dw, bh)
    ctx.restore()
  }

  if (left > EDGE_MARGIN_EPSILON && top > EDGE_MARGIN_EPSILON) {
    ctx.save()
    ctx.translate(left, top)
    ctx.scale(-1, -1)
    ctx.drawImage(source, sx, sy, stripW, stripH, 0, 0, left, top)
    ctx.restore()
  }

  if (rw > EDGE_MARGIN_EPSILON && top > EDGE_MARGIN_EPSILON) {
    ctx.save()
    ctx.translate(canvasWidth, top)
    ctx.scale(-1, -1)
    ctx.drawImage(source, sx + sw - stripW, sy, stripW, stripH, 0, 0, rw, top)
    ctx.restore()
  }

  if (left > EDGE_MARGIN_EPSILON && bh > EDGE_MARGIN_EPSILON) {
    ctx.save()
    ctx.translate(left, canvasHeight)
    ctx.scale(-1, -1)
    ctx.drawImage(source, sx, sy + sh - stripH, stripW, stripH, 0, 0, left, bh)
    ctx.restore()
  }

  if (rw > EDGE_MARGIN_EPSILON && bh > EDGE_MARGIN_EPSILON) {
    ctx.save()
    ctx.translate(canvasWidth, canvasHeight)
    ctx.scale(-1, -1)
    ctx.drawImage(source, sx + sw - stripW, sy + sh - stripH, stripW, stripH, 0, 0, rw, bh)
    ctx.restore()
  }
}

/** Computes the average RGB color across the cropped video frame for solid-fill ambient mode. */
export const computeAverageFrameColor = (
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  crop?: AmbientCrop,
): string | undefined => {
  const safeWidth = Math.max(0, width)
  const safeHeight = Math.max(0, height)
  if (safeWidth === 0 || safeHeight === 0 || pixels.length < safeWidth * safeHeight * 4) return undefined
  const sx = crop ? Math.max(0, Math.min(safeWidth, Math.floor(crop.x))) : 0
  const sy = crop ? Math.max(0, Math.min(safeHeight, Math.floor(crop.y))) : 0
  const sw = crop ? Math.max(1, Math.min(safeWidth - sx, Math.floor(crop.w))) : safeWidth
  const sh = crop ? Math.max(1, Math.min(safeHeight - sy, Math.floor(crop.h))) : safeHeight
  let rSum = 0
  let gSum = 0
  let bSum = 0
  let count = 0
  for (let py = sy; py < sy + sh; py += 1) {
    const rowOffset = py * safeWidth
    for (let px = sx; px < sx + sw; px += 1) {
      const i = (rowOffset + px) * 4
      rSum += pixels[i] ?? 0
      gSum += pixels[i + 1] ?? 0
      bSum += pixels[i + 2] ?? 0
      count += 1
    }
  }
  if (count === 0) return undefined
  return `rgb(${Math.round(rSum / count)}, ${Math.round(gSum / count)}, ${Math.round(bSum / count)})`
}

/**
 * Computes the share of the newest sample a paint blends in, `dtMs` after the previous paint. Painting every frame
 * (a baked glow) eases a scene cut over about 100 ms; painting only at each sample (a CSS blurred glow) covers most
 * of it in the first step.
 */
export const computeAmbientBlendAlpha = (
  dtMs: number,
  instant = false,
  tauMs = AMBIENT_BLEND_TAU_MS,
  minAlpha = AMBIENT_MIN_BLEND_ALPHA,
): number => {
  if (instant || !Number.isFinite(dtMs)) return 1
  if (tauMs === AMBIENT_BLEND_TAU_MS && dtMs >= AMBIENT_SNAP_DT_MS) return 1
  if (dtMs <= 0) return minAlpha
  return Math.min(1, Math.max(minAlpha, 1 - Math.exp(-dtMs / tauMs)))
}

/**
 * Area-averages cropped video pixels into a coarse color grid and applies a separable
 * [1, 2, 1] smoothing pass so AmbientGlow renders a soft gradient instead of sharp video detail.
 */
export const downsampleForGlow = (
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  crop?: AmbientCrop,
  outWidth = AMBIENT_GLOW_GRID_WIDTH,
  outHeight = AMBIENT_GLOW_GRID_HEIGHT,
  target?: Uint8ClampedArray,
): Uint8ClampedArray => {
  const gw = Math.max(1, Math.floor(outWidth))
  const gh = Math.max(1, Math.floor(outHeight))
  const out = target && target.length >= gw * gh * 4 ? target : new Uint8ClampedArray(gw * gh * 4)
  const safeWidth = Math.max(0, width)
  const safeHeight = Math.max(0, height)
  if (safeWidth === 0 || safeHeight === 0 || pixels.length < safeWidth * safeHeight * 4) {
    out.fill(0)
    return out
  }

  const sx = crop ? Math.max(0, Math.min(safeWidth - 1, Math.floor(crop.x))) : 0
  const sy = crop ? Math.max(0, Math.min(safeHeight - 1, Math.floor(crop.y))) : 0
  const sw = crop ? Math.max(1, Math.min(safeWidth - sx, Math.floor(crop.w))) : safeWidth
  const sh = crop ? Math.max(1, Math.min(safeHeight - sy, Math.floor(crop.h))) : safeHeight

  const totalCells = gw * gh * 3
  const current = new Float32Array(totalCells)
  const scratchBuf = new Float32Array(totalCells)

  for (let gy = 0; gy < gh; gy += 1) {
    const srcY0 = sy + (gy / gh) * sh
    const srcY1 = sy + ((gy + 1) / gh) * sh
    const pyStart = Math.max(sy, Math.floor(srcY0))
    const pyEnd = Math.min(sy + sh - 1, Math.floor(srcY1 - 1e-6))

    for (let gx = 0; gx < gw; gx += 1) {
      const srcX0 = sx + (gx / gw) * sw
      const srcX1 = sx + ((gx + 1) / gw) * sw
      const pxStart = Math.max(sx, Math.floor(srcX0))
      const pxEnd = Math.min(sx + sw - 1, Math.floor(srcX1 - 1e-6))

      let rSum = 0
      let gSum = 0
      let bSum = 0
      let weightSum = 0

      for (let py = pyStart; py <= pyEnd; py += 1) {
        const wy = Math.min(py + 1, srcY1) - Math.max(py, srcY0)
        if (wy <= 0) continue
        const rowOffset = py * safeWidth
        for (let px = pxStart; px <= pxEnd; px += 1) {
          const wx = Math.min(px + 1, srcX1) - Math.max(px, srcX0)
          if (wx <= 0) continue
          const w = wx * wy
          const i = (rowOffset + px) * 4
          rSum += (pixels[i] ?? 0) * w
          gSum += (pixels[i + 1] ?? 0) * w
          bSum += (pixels[i + 2] ?? 0) * w
          weightSum += w
        }
      }

      const dst = (gy * gw + gx) * 3
      const inv = weightSum > 0 ? 1 / weightSum : 0
      current[dst] = rSum * inv
      current[dst + 1] = gSum * inv
      current[dst + 2] = bSum * inv
    }
  }

  for (let pass = 0; pass < 2; pass += 1) {
    for (let gy = 0; gy < gh; gy += 1) {
      for (let gx = 0; gx < gw; gx += 1) {
        const c = (gy * gw + gx) * 3
        if (gw === 1) {
          scratchBuf[c] = current[c]!
          scratchBuf[c + 1] = current[c + 1]!
          scratchBuf[c + 2] = current[c + 2]!
          continue
        }
        if (gx === 0 || gx === gw - 1) {
          const n = (gy * gw + (gx === 0 ? 1 : gw - 2)) * 3
          scratchBuf[c] = (current[c]! * 2 + current[n]!) / 3
          scratchBuf[c + 1] = (current[c + 1]! * 2 + current[n + 1]!) / 3
          scratchBuf[c + 2] = (current[c + 2]! * 2 + current[n + 2]!) / 3
          continue
        }
        const l = (gy * gw + gx - 1) * 3
        const r = (gy * gw + gx + 1) * 3
        scratchBuf[c] = (current[l]! + current[c]! * 2 + current[r]!) * 0.25
        scratchBuf[c + 1] = (current[l + 1]! + current[c + 1]! * 2 + current[r + 1]!) * 0.25
        scratchBuf[c + 2] = (current[l + 2]! + current[c + 2]! * 2 + current[r + 2]!) * 0.25
      }
    }

    for (let gy = 0; gy < gh; gy += 1) {
      const cRow = gy * gw
      for (let gx = 0; gx < gw; gx += 1) {
        const c = (cRow + gx) * 3
        if (gh === 1) {
          current[c] = scratchBuf[c]!
          current[c + 1] = scratchBuf[c + 1]!
          current[c + 2] = scratchBuf[c + 2]!
          continue
        }
        if (gy === 0 || gy === gh - 1) {
          const n = ((gy === 0 ? 1 : gh - 2) * gw + gx) * 3
          current[c] = (scratchBuf[c]! * 2 + scratchBuf[n]!) / 3
          current[c + 1] = (scratchBuf[c + 1]! * 2 + scratchBuf[n + 1]!) / 3
          current[c + 2] = (scratchBuf[c + 2]! * 2 + scratchBuf[n + 2]!) / 3
          continue
        }
        const t = ((gy - 1) * gw + gx) * 3
        const b = ((gy + 1) * gw + gx) * 3
        current[c] = (scratchBuf[t]! + scratchBuf[c]! * 2 + scratchBuf[b]!) * 0.25
        current[c + 1] = (scratchBuf[t + 1]! + scratchBuf[c + 1]! * 2 + scratchBuf[b + 1]!) * 0.25
        current[c + 2] = (scratchBuf[t + 2]! + scratchBuf[c + 2]! * 2 + scratchBuf[b + 2]!) * 0.25
      }
    }
  }

  for (let i = 0; i < gw * gh; i += 1) {
    const srcIdx = i * 3
    const dstIdx = i * 4
    out[dstIdx] = Math.round(current[srcIdx]!)
    out[dstIdx + 1] = Math.round(current[srcIdx + 1]!)
    out[dstIdx + 2] = Math.round(current[srcIdx + 2]!)
    out[dstIdx + 3] = 255
  }

  return out
}

/** Draws an ambient frame using edge matching, full-frame stretch, or averaged solid color. */
export const drawAmbientFrame = (
  ctx: AmbientDrawContext,
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  canvasWidth: number,
  canvasHeight: number,
  videoRect: AmbientVideoRect,
  crop: AmbientCrop | undefined,
  fillMode: AmbientFillMode,
  averageColor: string | undefined,
  clear = true,
  seamlessPasses?: number,
) => {
  if (fillMode === 'average' && averageColor && ctx.fillRect) {
    if (clear) ctx.clearRect(0, 0, canvasWidth, canvasHeight)
    if (canvasWidth <= 0 || canvasHeight <= 0) return
    ctx.fillStyle = averageColor
    ctx.fillRect(0, 0, canvasWidth, canvasHeight)
    return
  }
  if (fillMode === 'stretch') {
    if (clear) ctx.clearRect(0, 0, canvasWidth, canvasHeight)
    if (canvasWidth <= 0 || canvasHeight <= 0 || sourceWidth <= 0 || sourceHeight <= 0) return
    const sx = crop ? Math.max(0, Math.min(sourceWidth, crop.x)) : 0
    const sy = crop ? Math.max(0, Math.min(sourceHeight, crop.y)) : 0
    const sw = crop ? Math.max(1, Math.min(sourceWidth - sx, crop.w)) : sourceWidth
    const sh = crop ? Math.max(1, Math.min(sourceHeight - sy, crop.h)) : sourceHeight
    ctx.drawImage(source, sx, sy, sw, sh, 0, 0, canvasWidth, canvasHeight)
    return
  }
  if (clear) ctx.clearRect(0, 0, canvasWidth, canvasHeight)
  // WebKit antialiases the fractional edges where the mirrored strips meet the picture, and those half covered pixels
  // showed through the blur as a dark seam around the video once the glow stopped repainting the same frame dozens of
  // times a second (WebKit 26.5, 2026-12-01): 70% opaque where four pieces meet. Four passes leave them over 99%
  // opaque, in the colors repainting gave them; baked canvases blur the buffer via ctx.filter so one pass suffices.
  const passes = seamlessPasses ?? (clear ? 4 : 1)
  for (let pass = 0; pass < passes; pass += 1) {
    drawEdgeMatchedFrame(ctx, source, sourceWidth, sourceHeight, canvasWidth, canvasHeight, videoRect, crop, false)
  }
}

let canvasFilterSupport: boolean | undefined

/**
 * Whether 2D canvases apply `ctx.filter`, so the glow's blur can be baked into a small canvas instead of a CSS
 * filter. WebKit 26.5 has none (2026-12-01) and keeps the CSS filter.
 */
export const supportsCanvasFilter = (): boolean => {
  canvasFilterSupport ??= typeof CanvasRenderingContext2D !== 'undefined' && 'filter' in CanvasRenderingContext2D.prototype
  return canvasFilterSupport
}

/**
 * WebKit/Safari leaks roughly one IOSurface per `createImageBitmap(video)` call (APP-1334), whereas synchronous
 * `drawImage(video)` into the 32x18 scratch canvas stays flat and faster on WebKit.
 */
export const shouldUseImageBitmapSampling = (
  userAgent = typeof navigator === 'undefined' ? '' : navigator.userAgent,
): boolean => {
  if (typeof createImageBitmap !== 'function') return false
  const isWebKit = /AppleWebKit\//i.test(userAgent) && !/Chrome\/|Chromium\//i.test(userAgent)
  return !isWebKit
}

export type AmbientBakedCanvas = {
  width: number
  height: number
  /** The `ctx.filter` that, drawn into a canvas of `width` by `height` stretched to the CSS box, matches the CSS filter. */
  filter: string
}

/**
 * Sizes a canvas shown at `cssWidth` by `cssHeight` so `filter`'s blur covers about `AMBIENT_BAKED_BLUR_PX` of its
 * pixels. With a software GPU (Chrome's headless shell, 1080p25 video), the CSS blur of 38 to 135 px kept the GPU
 * process at 99.6% and dropped 91 of 751 frames, and still 66 to 74 with the video sampled 10 times a second; baked
 * into a small canvas it took 30% and dropped none (APP-1212, 2026-12-01).
 */
export const computeAmbientBakedCanvas = (
  cssWidth: number,
  cssHeight: number,
  filter: AmbientFilter,
  remPx: number,
): AmbientBakedCanvas => {
  const safeWidth = Number.isFinite(cssWidth) && cssWidth > 0 ? cssWidth : 0
  const safeHeight = Number.isFinite(cssHeight) && cssHeight > 0 ? cssHeight : 0
  const blurPx = Math.max(0, filter.blurRem * remPx)
  const scale = Math.max(1, blurPx / AMBIENT_BAKED_BLUR_PX)
  const width = Math.max(1, Math.round(safeWidth / scale))
  const height = Math.max(1, Math.round(safeHeight / scale))
  const blur = safeWidth > 0 ? blurPx * width / safeWidth : blurPx / scale
  return {
    width,
    height,
    filter: `blur(${blur.toFixed(2)}px) saturate(${filter.saturate}) brightness(${filter.brightness})`,
  }
}

type CanvasTarget = {
  canvas: HTMLCanvasElement
  // What the sampler paints and blends: the shown canvas itself under a CSS filter, or a sample-sized canvas the
  // shown one redraws through a baked filter. Blending there keeps every pixel opaque, where blending the blurred
  // canvas would build up alpha along its faded edges.
  source: HTMLCanvasElement
  kind: 'glow' | 'bars'
  fullPage: boolean
  fillMode: AmbientFillMode
  filter: AmbientFilter
  bakedFilter: string
  seeded: boolean
  rectDirty: boolean
  cachedRect?: AmbientVideoRect
  measuredKey: string
  lastRectKey: string
  lastFillMode?: AmbientFillMode
  visible: boolean
  covered: boolean
}

type VideoSampler = {
  targets: Set<CanvasTarget>
  hasSample: () => boolean
  hasAverageColor: () => boolean
  sample: (instant: boolean) => void
  drawTarget: (target: CanvasTarget, instant: boolean, alpha: number) => void
  redrawOnScroll: (target: CanvasTarget) => void
  revive: (target: CanvasTarget, change: () => void) => void
  destroy: () => void
}

const samplers = new WeakMap<HTMLVideoElement, VideoSampler>()

const rootRemPx = () => {
  const size = Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
  return Number.isFinite(size) && size > 0 ? size : 16
}

const measureTarget = (video: HTMLVideoElement, target: CanvasTarget, resizeBaked = true) => {
  const { canvas, source } = target
  const cRect = canvas.getBoundingClientRect()
  const vRect = video.getBoundingClientRect()
  const measurable = cRect.width > 0 && cRect.height > 0 && vRect.width > 0 && vRect.height > 0
  const contained = computeContainedVideoRect(vRect.width, vRect.height, video.videoWidth, video.videoHeight)
  const rect = measurable
    ? {
        x: (vRect.left + contained.x - cRect.left) * source.width / cRect.width,
        y: (vRect.top + contained.y - cRect.top) * source.height / cRect.height,
        width: contained.width * source.width / cRect.width,
        height: contained.height * source.height / cRect.height,
      }
    : computeContainedVideoRect(source.width, source.height, video.videoWidth, video.videoHeight)
  target.cachedRect = rect
  target.measuredKey = `${rect.x.toFixed(2)},${rect.y.toFixed(2)},${rect.width.toFixed(2)},${rect.height.toFixed(2)}`
  target.rectDirty = false

  // The bars sit behind the video, so they show nothing while the picture fills the whole player.
  const box = target.kind === 'bars' ? canvas.parentElement?.getBoundingClientRect() : undefined
  target.covered = Boolean(
    measurable && box && box.width > 0 && box.height > 0
    && vRect.left + contained.x <= box.left + 1
    && vRect.top + contained.y <= box.top + 1
    && vRect.left + contained.x + contained.width >= box.right - 1
    && vRect.top + contained.y + contained.height >= box.bottom - 1,
  )

  if (source === canvas || !resizeBaked) return
  const baked = computeAmbientBakedCanvas(cRect.width, cRect.height, target.filter, rootRemPx())
  if (canvas.width !== baked.width) canvas.width = baked.width
  if (canvas.height !== baked.height) canvas.height = baked.height
  target.bakedFilter = baked.filter
  if (canvas.dataset.ambientBakedFilter !== baked.filter) canvas.dataset.ambientBakedFilter = baked.filter
}

const presentTarget = (target: CanvasTarget) => {
  const { canvas, source } = target
  if (source === canvas) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'medium'
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.filter = target.bakedFilter
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
  ctx.filter = 'none'
}

const isLive = (target: CanvasTarget) => target.visible && !target.covered

const maxChannelDelta = (a: Uint8ClampedArray, b: Uint8ClampedArray) => {
  let max = 0
  for (let i = 0; i < a.length; i += 4) {
    max = Math.max(max, Math.abs(a[i]! - b[i]!), Math.abs(a[i + 1]! - b[i + 1]!), Math.abs(a[i + 2]! - b[i + 2]!))
  }
  return max
}

const createVideoSampler = (video: HTMLVideoElement): VideoSampler => {
  const scratch = document.createElement('canvas')
  scratch.width = AMBIENT_SAMPLE_WIDTH
  scratch.height = AMBIENT_SAMPLE_HEIGHT
  // An explicit false keeps the canvas on the GPU, which shrinks the frame before the tiny readback. With true, or
  // with no hint, Chromium copies the whole decoded frame back first: 3.1 ms per sample at 1080p and 7 ms at 2160p,
  // against 0.15 ms plus 1.1 ms for getImageData (Chrome 159, Metal, 2026-12-01).
  const scratchCtx = scratch.getContext('2d', { willReadFrequently: false })
  if (scratchCtx) {
    scratchCtx.imageSmoothingEnabled = true
    scratchCtx.imageSmoothingQuality = 'medium'
  }

  // Two-step 2x GPU pyramid keeps glow softening identical across readback and non-readback samples
  // instead of alternating smoothed CPU putImageData with unsmoothed drawImage(scratch).
  const pyramid16 = document.createElement('canvas')
  pyramid16.width = 16
  pyramid16.height = 9
  const pyramid16Ctx = pyramid16.getContext('2d')
  if (pyramid16Ctx) {
    pyramid16Ctx.imageSmoothingEnabled = true
    pyramid16Ctx.imageSmoothingQuality = 'medium'
  }

  const glowCanvas = document.createElement('canvas')
  glowCanvas.width = AMBIENT_GLOW_GRID_WIDTH
  glowCanvas.height = AMBIENT_GLOW_GRID_HEIGHT
  const glowCtx = glowCanvas.getContext('2d')
  if (glowCtx) {
    glowCtx.imageSmoothingEnabled = true
    glowCtx.imageSmoothingQuality = 'medium'
  }

  const pyramid4 = document.createElement('canvas')
  pyramid4.width = 4
  pyramid4.height = 3
  const pyramid4Ctx = pyramid4.getContext('2d')
  if (pyramid4Ctx) {
    pyramid4Ctx.imageSmoothingEnabled = true
    pyramid4Ctx.imageSmoothingQuality = 'medium'
  }

  const previousPixels = new Uint8ClampedArray(AMBIENT_SAMPLE_WIDTH * AMBIENT_SAMPLE_HEIGHT * 4)

  const targets = new Set<CanvasTarget>()
  let lastCrop: AmbientCrop = { x: 0, y: 0, w: AMBIENT_SAMPLE_WIDTH, h: AMBIENT_SAMPLE_HEIGHT }
  let cropState: AmbientCropState = { crop: lastCrop, streak: 0 }
  let lastAverageColor: string | undefined
  let glowUsesCroppedGrid = false
  let hasSample = false
  let frameId = 0
  let vfcId = 0
  let easeId = 0
  let lastSampled = Number.NEGATIVE_INFINITY
  let lastReadbackAt = Number.NEGATIVE_INFINITY
  let lastFrameKey: number | undefined
  let lastPainted = 0
  let sampleSeq = 0
  let captureInFlight = false
  let destroyed = false
  // An upper bound, in 8-bit levels, on how far the painted glow still is from the newest sample.
  let pendingLevels = 0

  const anyLive = () => {
    for (const target of targets) if (isLive(target)) return true
    return false
  }

  const anyBaked = () => {
    for (const target of targets) if (target.source !== target.canvas) return true
    return false
  }

  const updateGlowCanvas = (crop: AmbientCrop): boolean => {
    if (!glowCtx || !pyramid16Ctx || !pyramid4Ctx) return false
    pyramid16Ctx.clearRect(0, 0, pyramid16.width, pyramid16.height)
    pyramid16Ctx.drawImage(scratch, crop.x, crop.y, crop.w, crop.h, 0, 0, pyramid16.width, pyramid16.height)
    glowCtx.clearRect(0, 0, AMBIENT_GLOW_GRID_WIDTH, AMBIENT_GLOW_GRID_HEIGHT)
    glowCtx.drawImage(pyramid16, 0, 0, pyramid16.width, pyramid16.height, 0, 0, AMBIENT_GLOW_GRID_WIDTH, AMBIENT_GLOW_GRID_HEIGHT)
    pyramid4Ctx.clearRect(0, 0, pyramid4.width, pyramid4.height)
    pyramid4Ctx.drawImage(glowCanvas, 0, 0, AMBIENT_GLOW_GRID_WIDTH, AMBIENT_GLOW_GRID_HEIGHT, 0, 0, pyramid4.width, pyramid4.height)
    glowCtx.clearRect(0, 0, AMBIENT_GLOW_GRID_WIDTH, AMBIENT_GLOW_GRID_HEIGHT)
    glowCtx.drawImage(pyramid4, 0, 0, pyramid4.width, pyramid4.height, 0, 0, AMBIENT_GLOW_GRID_WIDTH, AMBIENT_GLOW_GRID_HEIGHT)
    return true
  }

  const drawTarget = (target: CanvasTarget, instant: boolean, alpha: number) => {
    if (!hasSample) return
    if (target.rectDirty || !target.cachedRect) measureTarget(video, target)
    if (!isLive(target)) {
      target.seeded = false
      return
    }
    const ctx = target.source.getContext('2d')
    const rect = target.cachedRect
    if (!ctx || !rect) return
    const key = target.measuredKey
    const snap = instant || !target.seeded || target.lastRectKey !== key || target.lastFillMode !== target.fillMode || alpha >= 1
    const previousAlpha = ctx.globalAlpha
    const previousSmoothing = ctx.imageSmoothingEnabled
    const previousQuality = ctx.imageSmoothingQuality
    ctx.globalAlpha = snap ? 1 : alpha
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'medium'
    const { width, height } = target.source
    const seamlessPasses = target.source !== target.canvas ? 1 : undefined
    if (target.kind === 'glow') {
      const sourceCrop = glowUsesCroppedGrid ? undefined : lastCrop
      drawAmbientFrame(ctx, glowCanvas, AMBIENT_GLOW_GRID_WIDTH, AMBIENT_GLOW_GRID_HEIGHT, width, height, rect, sourceCrop, target.fillMode, lastAverageColor, snap, seamlessPasses)
    } else {
      drawAmbientFrame(ctx, scratch, AMBIENT_SAMPLE_WIDTH, AMBIENT_SAMPLE_HEIGHT, width, height, rect, lastCrop, target.fillMode, lastAverageColor, snap, seamlessPasses)
    }
    ctx.globalAlpha = previousAlpha
    ctx.imageSmoothingEnabled = previousSmoothing
    ctx.imageSmoothingQuality = previousQuality
    target.seeded = true
    target.lastRectKey = key
    target.lastFillMode = target.fillMode
    presentTarget(target)
  }

  const paintTargets = (instant: boolean, now: number) => {
    const rawDt = lastPainted > 0 ? now - lastPainted : Number.POSITIVE_INFINITY
    const dtMs = instant
      ? rawDt
      : Number.isFinite(rawDt)
        ? Math.min(rawDt, AMBIENT_INTERVAL_MS)
        : paintInterval()
    let minAlpha = 1
    let paintedLive = false
    for (const target of targets) {
      const alpha = target.fullPage
        ? computeAmbientBlendAlpha(dtMs, instant, AMBIENT_FULL_PAGE_BLEND_TAU_MS, AMBIENT_FULL_PAGE_MIN_BLEND_ALPHA)
        : computeAmbientBlendAlpha(dtMs, instant)
      drawTarget(target, instant, alpha)
      if (isLive(target)) {
        paintedLive = true
        minAlpha = Math.min(minAlpha, alpha)
      }
    }
    lastPainted = now
    pendingLevels = instant || !paintedLive || minAlpha >= 1 ? 0 : pendingLevels * (1 - minAlpha)
  }

  const processScratchFrame = (instant: boolean, now: number) => {
    let crop = lastCrop
    let averageColor = lastAverageColor
    let delta = 0
    const needsAverage = [...targets].some(target => target.fillMode === 'average')
    const readbackInterval = pendingLevels < AMBIENT_SETTLED_LEVELS ? AMBIENT_READBACK_SETTLED_MS : AMBIENT_READBACK_ACTIVE_MS
    const shouldReadback = !hasSample || instant || (needsAverage && lastAverageColor === undefined) || (now - lastReadbackAt >= readbackInterval - 15)
    if (shouldReadback) {
      lastReadbackAt = now
      delta = 255
      try {
        const data = scratchCtx!.getImageData(0, 0, AMBIENT_SAMPLE_WIDTH, AMBIENT_SAMPLE_HEIGHT).data
        const detectedCrop = detectSymmetricBarCrop(data, AMBIENT_SAMPLE_WIDTH, AMBIENT_SAMPLE_HEIGHT)
        const hasSignal = hasAmbientFrameSignal(data, AMBIENT_SAMPLE_WIDTH, AMBIENT_SAMPLE_HEIGHT)
        cropState = nextStabilizedAmbientCrop(cropState, detectedCrop, { instant: instant || !hasSample, hasSignal })
        crop = cropState.crop
        if (needsAverage) {
          averageColor = computeAverageFrameColor(data, AMBIENT_SAMPLE_WIDTH, AMBIENT_SAMPLE_HEIGHT, crop)
        }
        const sameCrop = sameAmbientCrop(crop, lastCrop)
        if (hasSample && glowUsesCroppedGrid && sameCrop) delta = maxChannelDelta(data, previousPixels)
        previousPixels.set(data)
      } catch {
        // Cross-origin readback blocked; fall back to low-res canvas draw below.
      }
    }
    glowUsesCroppedGrid = updateGlowCanvas(crop)
    lastCrop = crop
    lastAverageColor = averageColor
    hasSample = true
    lastSampled = now
    if (instant) {
      paintTargets(true, now)
      return
    }
    if (!shouldReadback && pendingLevels >= AMBIENT_SETTLED_LEVELS) {
      pendingLevels = Math.max(pendingLevels, AMBIENT_SETTLED_LEVELS * 4)
    }
    // A settled glow starts easing as if one paint interval had passed, rather than snapping after a long idle.
    if (delta > 0 && pendingLevels < AMBIENT_SETTLED_LEVELS) lastPainted = Math.max(lastPainted, now - paintInterval())
    if (delta > 0) pendingLevels = Math.min(255, pendingLevels + delta)
    if (pendingLevels >= AMBIENT_SETTLED_LEVELS) paintTargets(false, now)
    scheduleEase()
  }

  const sample = (instant: boolean, now = performance.now()) => {
    if (destroyed || !scratchCtx || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) return
    if (!instant && !anyLive()) return
    const drawSync = () => {
      sampleSeq += 1
      scratchCtx.drawImage(video, 0, 0, AMBIENT_SAMPLE_WIDTH, AMBIENT_SAMPLE_HEIGHT)
      processScratchFrame(instant, now)
    }
    if (instant || !shouldUseImageBitmapSampling()) {
      try {
        drawSync()
      } catch {
        // Ignore transient frame-read errors before the first decoded frame.
      }
      return
    }
    if (captureInFlight) return
    captureInFlight = true
    lastSampled = now
    const seq = ++sampleSeq
    void createImageBitmap(video, {
      resizeWidth: AMBIENT_SAMPLE_WIDTH,
      resizeHeight: AMBIENT_SAMPLE_HEIGHT,
      resizeQuality: 'medium',
    })
      .then(
        (bitmap) => {
          captureInFlight = false
          try {
            if (destroyed || seq !== sampleSeq) return
            if (!anyLive() || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) return
            scratchCtx.clearRect(0, 0, AMBIENT_SAMPLE_WIDTH, AMBIENT_SAMPLE_HEIGHT)
            scratchCtx.drawImage(bitmap, 0, 0, AMBIENT_SAMPLE_WIDTH, AMBIENT_SAMPLE_HEIGHT)
            processScratchFrame(false, performance.now())
          } catch {
            // Ignore transient frame-read errors once bitmap capture succeeded.
          } finally {
            bitmap.close()
          }
        },
        () => {
          captureInFlight = false
          if (destroyed || seq !== sampleSeq) return
          try {
            drawSync()
          } catch {
            // Ignore transient frame-read errors before the first decoded frame.
          }
        },
      )
  }

  const cancelLoop = () => {
    if (frameId !== 0) {
      cancelAnimationFrame(frameId)
      frameId = 0
    }
    if (vfcId !== 0 && typeof video.cancelVideoFrameCallback === 'function') {
      video.cancelVideoFrameCallback(vfcId)
      vfcId = 0
    }
    if (easeId !== 0) {
      cancelAnimationFrame(easeId)
      easeId = 0
    }
  }

  const playing = () => !video.paused && !video.ended && document.visibilityState === 'visible'

  // A CSS blurred glow paints only at samples, since each paint makes the browser redo the blur.
  const paintInterval = () => anyBaked() ? AMBIENT_PAINT_INTERVAL_MS : AMBIENT_INTERVAL_MS

  // Video frames pace the easing paints (`tick`). Once they come two paint intervals apart (a slideshow, a lyric video,
  // a slow playback rate), animation frames take over, so a cut does not hold a half blended glow until the next video
  // frame. Painting on every animation frame instead added a third more paints to 25 fps video (APP-1212, 2026-12-01).
  const ease = (now: number) => {
    easeId = 0
    if (!playing() || !anyLive()) return
    if (now - lastPainted >= 2 * paintInterval()) paintTargets(false, now)
    scheduleEase()
  }

  const scheduleEase = () => {
    if (easeId === 0 && pendingLevels >= AMBIENT_SETTLED_LEVELS) easeId = requestAnimationFrame(ease)
  }

  // `now` is the frame's timestamp and `frameKey` tells frames apart, so a callback showing the frame already sampled
  // reads nothing back.
  const tick = (now: number, frameKey: number) => {
    if (!playing()) return
    if (anyLive()) {
      if (now - lastSampled >= AMBIENT_INTERVAL_MS - 5 && frameKey !== lastFrameKey) {
        lastFrameKey = frameKey
        sample(false, now)
      } else if (pendingLevels >= AMBIENT_SETTLED_LEVELS && now - lastPainted >= AMBIENT_PAINT_INTERVAL_MS && anyBaked()) {
        paintTargets(false, now)
      }
    }
    scheduleNext()
  }

  const scheduleNext = () => {
    if (!playing()) return
    if (typeof video.requestVideoFrameCallback === 'function') {
      vfcId = video.requestVideoFrameCallback((now, metadata) => {
        vfcId = 0
        tick(now, metadata.presentedFrames)
      })
      return
    }
    frameId = requestAnimationFrame((now) => {
      frameId = 0
      tick(now, video.currentTime)
    })
  }

  const onResize = () => {
    for (const target of targets) target.rectDirty = true
    sample(!hasSample || video.paused)
  }

  const syncPlayback = () => {
    sample(true)
    cancelLoop()
    scheduleNext()
  }

  const resumePlayback = () => {
    if (!hasSample) sample(true)
    cancelLoop()
    scheduleNext()
  }

  const onPause = () => {
    cancelLoop()
    if (!hasSample) sample(true)
  }

  const onSeeked = () => sample(true)

  // Redraws one target after `change` resizes or reveals it. While the loop already samples for a live target (this one
  // included, as it was before the change) or the video is paused, the newest sample is current, so a window drag
  // resize reads nothing back; otherwise it takes a new one.
  const revive = (target: CanvasTarget, change: () => void) => {
    const current = hasSample && (video.paused || anyLive())
    change()
    if (current) drawTarget(target, true, 1)
    // an off-screen canvas needs nothing now: the IntersectionObserver reads the video again when it comes back
    else if (target.visible) sample(true)
  }

  const redrawOnScroll = (target: CanvasTarget) => {
    if (!hasSample || !target.visible) return
    const prevKey = target.measuredKey
    const prevSeeded = target.seeded
    const needsBakeResize = target.source !== target.canvas && target.canvas.dataset.ambientBakedFilter === undefined
    measureTarget(video, target, needsBakeResize)
    if (!isLive(target)) {
      target.seeded = false
      return
    }
    if (prevSeeded && prevKey === target.measuredKey) return
    drawTarget(target, true, 1)
  }

  video.addEventListener('loadedmetadata', syncPlayback)
  video.addEventListener('loadeddata', syncPlayback)
  video.addEventListener('resize', onResize)
  video.addEventListener('playing', resumePlayback)
  video.addEventListener('seeked', onSeeked)
  video.addEventListener('play', resumePlayback)
  video.addEventListener('pause', onPause)
  document.addEventListener('visibilitychange', syncPlayback)
  syncPlayback()

  return {
    targets,
    hasSample: () => hasSample,
    hasAverageColor: () => lastAverageColor !== undefined,
    sample: instant => sample(instant),
    drawTarget,
    redrawOnScroll,
    revive,
    destroy: () => {
      destroyed = true
      cancelLoop()
      video.removeEventListener('loadedmetadata', syncPlayback)
      video.removeEventListener('loadeddata', syncPlayback)
      video.removeEventListener('resize', onResize)
      video.removeEventListener('playing', resumePlayback)
      video.removeEventListener('seeked', onSeeked)
      video.removeEventListener('play', resumePlayback)
      video.removeEventListener('pause', onPause)
      document.removeEventListener('visibilitychange', syncPlayback)
    },
  }
}

const subscribeAmbientVideo = (
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  kind: 'glow' | 'bars',
  fillMode: AmbientFillMode,
  filter: AmbientFilter,
  fullPage = false,
) => {
  let sampler = samplers.get(video)
  if (!sampler) {
    sampler = createVideoSampler(video)
    samplers.set(video, sampler)
  }
  const source = supportsCanvasFilter() ? document.createElement('canvas') : canvas
  if (source !== canvas) {
    source.width = AMBIENT_SAMPLE_WIDTH
    source.height = AMBIENT_SAMPLE_HEIGHT
  }
  const target: CanvasTarget = {
    canvas,
    source,
    kind,
    fullPage,
    fillMode,
    filter,
    bakedFilter: 'none',
    seeded: false,
    rectDirty: true,
    measuredKey: '',
    lastRectKey: '',
    visible: true,
    covered: false,
  }
  sampler.targets.add(target)
  if (sampler.hasSample() && (fillMode !== 'average' || sampler.hasAverageColor())) sampler.drawTarget(target, true, 1)
  else sampler.sample(true)
  const markDirtyAndRedraw = () => sampler?.revive(target, () => {
    target.rectDirty = true
  })
  let initialObserve = true
  const observer = typeof ResizeObserver !== 'undefined'
    ? new ResizeObserver(() => {
        if (initialObserve) {
          initialObserve = false
          return
        }
        markDirtyAndRedraw()
      })
    : undefined
  observer?.observe(video)
  observer?.observe(canvas)
  if (canvas.parentElement) observer?.observe(canvas.parentElement)
  const visibility = typeof IntersectionObserver !== 'undefined'
    ? new IntersectionObserver((entries) => {
        const entry = entries[entries.length - 1]
        if (!entry || entry.isIntersecting === target.visible) return
        if (!entry.isIntersecting) {
          target.visible = false
          return
        }
        sampler?.revive(target, () => {
          target.visible = true
        })
      })
    : undefined
  visibility?.observe(canvas)
  window.addEventListener('resize', markDirtyAndRedraw)
  document.addEventListener('fullscreenchange', markDirtyAndRedraw)
  document.addEventListener('webkitfullscreenchange', markDirtyAndRedraw)
  // A still scene paints nothing between samples, so the full-page glow redraws its mirrored edges from the newest
  // sample on the frame after a scroll moves the video under it.
  let scrollFrame = 0
  const onScroll = () => {
    target.rectDirty = true
    if (scrollFrame !== 0) return
    scrollFrame = requestAnimationFrame(() => {
      scrollFrame = 0
      sampler?.redrawOnScroll(target)
    })
  }
  if (fullPage) window.addEventListener('scroll', onScroll, { passive: true })
  return () => {
    observer?.disconnect()
    visibility?.disconnect()
    window.removeEventListener('resize', markDirtyAndRedraw)
    document.removeEventListener('fullscreenchange', markDirtyAndRedraw)
    document.removeEventListener('webkitfullscreenchange', markDirtyAndRedraw)
    if (fullPage) window.removeEventListener('scroll', onScroll)
    if (scrollFrame !== 0) cancelAnimationFrame(scrollFrame)
    sampler.targets.delete(target)
    if (sampler.targets.size === 0) {
      sampler.destroy()
      if (samplers.get(video) === sampler) samplers.delete(video)
    }
  }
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

// Drawn behind <video> without z-index so transparent object-fit: contain pillarbox/letterbox areas show the video's colors while player controls keep stacking above <video>.
const barsStyle = css`
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  transition: opacity 0.2s ease;
  mask-image: linear-gradient(90deg, rgba(0, 0, 0, 0.88) 0%, rgba(0, 0, 0, 1) 10%, rgba(0, 0, 0, 1) 90%, rgba(0, 0, 0, 0.88) 100%);
  -webkit-mask-image: linear-gradient(90deg, rgba(0, 0, 0, 0.88) 0%, rgba(0, 0, 0, 1) 10%, rgba(0, 0, 0, 1) 90%, rgba(0, 0, 0, 0.88) 100%);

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
    const unsubscribe = subscribeAmbientVideo(video, canvas, 'glow', resolvedFillMode, vars.filterSpec, resolvedArea === 'full-page')
    return () => {
      unsubscribe()
    }
  }, [active, video, resolvedFillMode, resolvedArea, vars.filter])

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
        '--ambient-mask': vars.mask,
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
    return subscribeAmbientVideo(video, canvas, 'bars', resolvedFillMode, filter)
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
      }}
      aria-hidden='true'
    >
      <canvas ref={canvasRef} width={AMBIENT_SAMPLE_WIDTH} height={AMBIENT_SAMPLE_HEIGHT} />
    </div>
  )
}
