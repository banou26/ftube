import type { AmbientArea, AmbientFillMode, AmbientPlacement } from './ambient-options'

import { css } from '@emotion/react'
import { useEffect, useRef, useState } from 'preact/hooks'

import { useSetting } from '../settings'
import {
  coerceAmbientArea,
  coerceAmbientFillMode,
  coerceAmbientSpread,
  computeAmbientGlowVars,
} from './ambient-options'

export const AMBIENT_SAMPLE_WIDTH = 32
export const AMBIENT_SAMPLE_HEIGHT = 18
export const AMBIENT_GLOW_GRID_WIDTH = 8
export const AMBIENT_GLOW_GRID_HEIGHT = 5
export const AMBIENT_OPACITY = 0.72
export const AMBIENT_BAR_OPACITY = 0.88
export const AMBIENT_INTERVAL_MS = 20
export const AMBIENT_BLEND_TAU_MS = 24
export const AMBIENT_MIN_BLEND_ALPHA = 0.6
export const AMBIENT_SNAP_DT_MS = 85
export const AMBIENT_BARS_FILTER_DEFAULT = 'blur(3.8rem) saturate(1.55) brightness(0.92)'
export const AMBIENT_BARS_FILTER_VIVID = 'blur(3.8rem) saturate(2.1) brightness(1.02)'

const BLACK_THRESHOLD = 28
const SIGNAL_THRESHOLD = 36
const MAX_CROP_FRACTION = 0.2
const EDGE_MARGIN_EPSILON = 0.05

export type AmbientState = {
  enabled: boolean
  fullscreen: boolean
  docked: boolean
  reducedMotion: boolean
}

export type AmbientBarState = AmbientState & {
  hasFrame: boolean
  blocked: boolean
  fullPage?: boolean
}

export type WatchAmbientSurfaceState = {
  fullPageBackdrop: boolean
  seamlessSurface: boolean
}

export type AmbientCrop = {
  x: number
  y: number
  w: number
  h: number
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
 * Computes the halo opacity so ambient lighting shows only on the watch page
 * when enabled and motion is allowed.
 */
export const ambientOpacity = ({ enabled, fullscreen, docked, reducedMotion }: AmbientState) =>
  enabled && !fullscreen && !docked && !reducedMotion ? AMBIENT_OPACITY : 0

/**
 * Computes the inner bar-backdrop opacity so colored pillarbox/letterbox fills
 * appear inside the watch player once a decoded video frame is ready, staying hidden
 * when Watch full-page ambient mode spans behind a transparent player surface.
 */
export const ambientBarOpacity = ({ enabled, fullscreen, docked, reducedMotion, hasFrame, blocked, fullPage = false }: AmbientBarState) =>
  enabled && !fullscreen && !docked && !reducedMotion && !fullPage && hasFrame && !blocked ? AMBIENT_BAR_OPACITY : 0

/**
 * Resolves whether Watch player bars should be suppressed (`fullPageBackdrop`) and
 * whether the stage container should paint transparent (`seamlessSurface`) so the
 * full-page ambient glow extends seamlessly behind the header and stage.
 * Full-page Watch mode intentionally suppresses AmbientBars in both dark and light
 * themes so the viewport-spanning glow flows continuously with no seam.
 */
export const resolveWatchAmbientSurface = ({
  ambientMode,
  ambientArea,
  docked,
  inDocumentPip,
  fullscreen,
  reducedMotion,
  scrollSuppressed = false,
  hasFrame,
  blocked,
}: {
  ambientMode: boolean
  ambientArea: AmbientArea
  docked: boolean
  inDocumentPip: boolean
  fullscreen: boolean
  reducedMotion: boolean
  scrollSuppressed?: boolean
  hasFrame: boolean
  blocked: boolean
}): WatchAmbientSurfaceState => {
  const fullPageBackdrop = ambientMode && ambientArea === 'full-page' && !docked && !inDocumentPip && !fullscreen && !reducedMotion
  return {
    fullPageBackdrop,
    seamlessSurface: fullPageBackdrop && !scrollSuppressed && hasFrame && !blocked,
  }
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

/** Computes the temporal smoothing alpha so scene changes track well within 100ms without hard strobe flicker. */
export const computeAmbientBlendAlpha = (dtMs: number, instant = false): number => {
  if (instant || !Number.isFinite(dtMs) || dtMs >= AMBIENT_SNAP_DT_MS) return 1
  if (dtMs <= 0) return AMBIENT_MIN_BLEND_ALPHA
  return Math.min(1, Math.max(AMBIENT_MIN_BLEND_ALPHA, 1 - Math.exp(-dtMs / AMBIENT_BLEND_TAU_MS)))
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
  drawEdgeMatchedFrame(ctx, source, sourceWidth, sourceHeight, canvasWidth, canvasHeight, videoRect, crop, clear)
}

type CanvasTarget = {
  canvas: HTMLCanvasElement
  kind: 'glow' | 'bars'
  fillMode: AmbientFillMode
  seeded: boolean
  rectDirty: boolean
  cachedRect?: AmbientVideoRect
  lastRectKey: string
  lastFillMode?: AmbientFillMode
}

type VideoSampler = {
  targets: Set<CanvasTarget>
  hasSample: () => boolean
  sample: (instant: boolean) => void
  drawTarget: (target: CanvasTarget, instant: boolean, alpha: number) => void
  destroy: () => void
}

const samplers = new WeakMap<HTMLVideoElement, VideoSampler>()

const rectForTarget = (
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
): { rect: AmbientVideoRect, key: string } => {
  const cw = canvas.width
  const ch = canvas.height
  const cRect = canvas.getBoundingClientRect()
  const vRect = video.getBoundingClientRect()
  const rect = cRect.width > 0 && cRect.height > 0 && vRect.width > 0 && vRect.height > 0
    ? (() => {
        const contained = computeContainedVideoRect(vRect.width, vRect.height, video.videoWidth, video.videoHeight)
        const sx = cw / cRect.width
        const sy = ch / cRect.height
        return {
          x: (vRect.left + contained.x - cRect.left) * sx,
          y: (vRect.top + contained.y - cRect.top) * sy,
          width: contained.width * sx,
          height: contained.height * sy,
        }
      })()
    : computeContainedVideoRect(cw, ch, video.videoWidth, video.videoHeight)
  const key = `${rect.x.toFixed(2)},${rect.y.toFixed(2)},${rect.width.toFixed(2)},${rect.height.toFixed(2)}`
  return { rect, key }
}

const createVideoSampler = (video: HTMLVideoElement): VideoSampler => {
  const scratch = document.createElement('canvas')
  scratch.width = AMBIENT_SAMPLE_WIDTH
  scratch.height = AMBIENT_SAMPLE_HEIGHT
  const scratchCtx = scratch.getContext('2d', { willReadFrequently: true })

  const glowCanvas = document.createElement('canvas')
  glowCanvas.width = AMBIENT_GLOW_GRID_WIDTH
  glowCanvas.height = AMBIENT_GLOW_GRID_HEIGHT
  const glowCtx = glowCanvas.getContext('2d')
  const glowImageData = glowCtx ? new ImageData(AMBIENT_GLOW_GRID_WIDTH, AMBIENT_GLOW_GRID_HEIGHT) : null

  const targets = new Set<CanvasTarget>()
  let lastCrop: AmbientCrop = { x: 0, y: 0, w: AMBIENT_SAMPLE_WIDTH, h: AMBIENT_SAMPLE_HEIGHT }
  let lastAverageColor: string | undefined
  let glowUsesCroppedGrid = false
  let hasSample = false
  let frameId = 0
  let vfcId = 0
  let lastDrawn = 0

  const drawTarget = (target: CanvasTarget, instant: boolean, alpha: number) => {
    if (!hasSample) return
    const ctx = target.canvas.getContext('2d')
    if (!ctx) return
    let rect = target.cachedRect
    let key = target.lastRectKey
    if (target.rectDirty || !rect) {
      const measured = rectForTarget(video, target.canvas)
      rect = measured.rect
      key = measured.key
      target.cachedRect = rect
      target.rectDirty = false
    }
    const snap = instant || !target.seeded || target.lastRectKey !== key || target.lastFillMode !== target.fillMode || alpha >= 1
    const previousAlpha = ctx.globalAlpha
    ctx.globalAlpha = snap ? 1 : alpha
    if (target.kind === 'glow') {
      const sourceCrop = glowUsesCroppedGrid ? undefined : lastCrop
      drawAmbientFrame(ctx, glowCanvas, AMBIENT_GLOW_GRID_WIDTH, AMBIENT_GLOW_GRID_HEIGHT, target.canvas.width, target.canvas.height, rect, sourceCrop, target.fillMode, lastAverageColor, snap)
    } else {
      drawAmbientFrame(ctx, scratch, AMBIENT_SAMPLE_WIDTH, AMBIENT_SAMPLE_HEIGHT, target.canvas.width, target.canvas.height, rect, lastCrop, target.fillMode, lastAverageColor, snap)
    }
    ctx.globalAlpha = previousAlpha
    target.seeded = true
    target.lastRectKey = key
    target.lastFillMode = target.fillMode
  }

  const sample = (instant: boolean) => {
    if (!scratchCtx || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) return
    try {
      const now = performance.now()
      const dtMs = lastDrawn > 0 ? now - lastDrawn : AMBIENT_SNAP_DT_MS
      const alpha = computeAmbientBlendAlpha(dtMs, instant)
      scratchCtx.drawImage(video, 0, 0, AMBIENT_SAMPLE_WIDTH, AMBIENT_SAMPLE_HEIGHT)
      let crop: AmbientCrop = { x: 0, y: 0, w: AMBIENT_SAMPLE_WIDTH, h: AMBIENT_SAMPLE_HEIGHT }
      let averageColor: string | undefined
      let downsampled = false
      try {
        const data = scratchCtx.getImageData(0, 0, AMBIENT_SAMPLE_WIDTH, AMBIENT_SAMPLE_HEIGHT).data
        crop = detectSymmetricBarCrop(data, AMBIENT_SAMPLE_WIDTH, AMBIENT_SAMPLE_HEIGHT)
        averageColor = computeAverageFrameColor(data, AMBIENT_SAMPLE_WIDTH, AMBIENT_SAMPLE_HEIGHT, crop)
        if (glowCtx && glowImageData) {
          downsampleForGlow(data, AMBIENT_SAMPLE_WIDTH, AMBIENT_SAMPLE_HEIGHT, crop, AMBIENT_GLOW_GRID_WIDTH, AMBIENT_GLOW_GRID_HEIGHT, glowImageData.data)
          glowCtx.putImageData(glowImageData, 0, 0)
          downsampled = true
        }
      } catch {
        // Cross-origin readback blocked; fall back to low-res canvas draw below.
      }
      if (!downsampled && glowCtx) {
        glowCtx.clearRect(0, 0, AMBIENT_GLOW_GRID_WIDTH, AMBIENT_GLOW_GRID_HEIGHT)
        glowCtx.drawImage(scratch, 0, 0, AMBIENT_GLOW_GRID_WIDTH, AMBIENT_GLOW_GRID_HEIGHT)
      }
      glowUsesCroppedGrid = downsampled
      lastCrop = crop
      lastAverageColor = averageColor
      hasSample = true
      lastDrawn = now
      for (const target of targets) drawTarget(target, instant, alpha)
    } catch {
      // Ignore transient frame-read errors before the first decoded frame.
    }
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
  }

  const scheduleNext = () => {
    if (video.paused || video.ended || document.visibilityState !== 'visible') return
    if (typeof video.requestVideoFrameCallback === 'function') {
      vfcId = video.requestVideoFrameCallback((now) => {
        vfcId = 0
        if (video.paused || video.ended || document.visibilityState !== 'visible') return
        if (now - lastDrawn >= AMBIENT_INTERVAL_MS) sample(false)
        scheduleNext()
      })
      return
    }
    frameId = requestAnimationFrame((now) => {
      frameId = 0
      if (video.paused || video.ended || document.visibilityState !== 'visible') return
      if (now - lastDrawn >= AMBIENT_INTERVAL_MS) sample(false)
      scheduleNext()
    })
  }

  const onResize = () => {
    for (const target of targets) target.rectDirty = true
    sample(true)
  }

  const syncPlayback = () => {
    sample(true)
    cancelLoop()
    if (!video.paused && !video.ended && document.visibilityState === 'visible') scheduleNext()
  }

  const onSeeked = () => sample(true)

  video.addEventListener('loadedmetadata', syncPlayback)
  video.addEventListener('loadeddata', syncPlayback)
  video.addEventListener('resize', onResize)
  video.addEventListener('playing', syncPlayback)
  video.addEventListener('seeked', onSeeked)
  video.addEventListener('play', syncPlayback)
  video.addEventListener('pause', syncPlayback)
  document.addEventListener('visibilitychange', syncPlayback)
  syncPlayback()

  return {
    targets,
    hasSample: () => hasSample,
    sample,
    drawTarget,
    destroy: () => {
      cancelLoop()
      video.removeEventListener('loadedmetadata', syncPlayback)
      video.removeEventListener('loadeddata', syncPlayback)
      video.removeEventListener('resize', onResize)
      video.removeEventListener('playing', syncPlayback)
      video.removeEventListener('seeked', onSeeked)
      video.removeEventListener('play', syncPlayback)
      video.removeEventListener('pause', syncPlayback)
      document.removeEventListener('visibilitychange', syncPlayback)
    },
  }
}

const subscribeAmbientVideo = (
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  kind: 'glow' | 'bars',
  fillMode: AmbientFillMode,
  trackViewportScroll = false,
) => {
  let sampler = samplers.get(video)
  if (!sampler) {
    sampler = createVideoSampler(video)
    samplers.set(video, sampler)
  }
  const target: CanvasTarget = { canvas, kind, fillMode, seeded: false, rectDirty: true, lastRectKey: '' }
  sampler.targets.add(target)
  if (sampler.hasSample()) sampler.drawTarget(target, true, 1)
  else sampler.sample(true)
  const markDirtyAndRedraw = () => {
    target.rectDirty = true
    sampler?.drawTarget(target, true, 1)
  }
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
  window.addEventListener('resize', markDirtyAndRedraw)
  const onScroll = () => {
    if (trackViewportScroll) target.rectDirty = true
  }
  if (trackViewportScroll) window.addEventListener('scroll', onScroll, { passive: true })
  return () => {
    observer?.disconnect()
    window.removeEventListener('resize', markDirtyAndRedraw)
    if (trackViewportScroll) window.removeEventListener('scroll', onScroll)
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
  pointer-events: none;
  opacity: calc(var(--ambient-opacity, 0) * var(--ambient-theme-scale, 1));
  transition: opacity 0.2s ease;
  mask-image: var(--ambient-mask, radial-gradient(ellipse 54% 54% at 50% 46%, rgba(0, 0, 0, 1) 48%, rgba(0, 0, 0, 0.78) 72%, rgba(0, 0, 0, 0.36) 90%, transparent 100%));
  -webkit-mask-image: var(--ambient-mask, radial-gradient(ellipse 54% 54% at 50% 46%, rgba(0, 0, 0, 1) 48%, rgba(0, 0, 0, 0.78) 72%, rgba(0, 0, 0, 0.36) 90%, transparent 100%));

  canvas {
    display: block;
    width: 100%;
    height: 100%;
    filter: var(--ambient-filter, blur(7.6rem) saturate(1.65) brightness(1.08));
    transform: translateZ(0);
  }

  /* Extend full-page canvas by the active blur bleed so CSS blurs sample mirrored edge colors instead of darkening the top header and edges. */
  &[data-ambient-area='full-page'] {
    overflow: hidden;

    canvas {
      position: absolute;
      top: calc(-1 * var(--ambient-bleed, 27.36rem));
      left: calc(-1 * var(--ambient-bleed, 27.36rem));
      width: calc(100% + 2 * var(--ambient-bleed, 27.36rem));
      height: calc(100% + 2 * var(--ambient-bleed, 27.36rem));
    }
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
    filter: var(--ambient-bars-filter, ${AMBIENT_BARS_FILTER_DEFAULT});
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
    const unsubscribe = subscribeAmbientVideo(video, canvas, 'glow', resolvedFillMode, resolvedArea === 'full-page')
    return () => {
      unsubscribe()
    }
  }, [active, video, resolvedFillMode, resolvedArea])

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
        '--ambient-filter': vars.filter,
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
  { video, enabled, fullscreen, docked, hasFrame, blocked, fullPage = false, fillMode }: {
    video: HTMLVideoElement | null
    enabled: boolean
    fullscreen: boolean
    docked: boolean
    hasFrame: boolean
    blocked: boolean
    fullPage?: boolean
    fillMode?: AmbientFillMode
  },
) => {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const reducedMotion = useReducedMotion()
  const settingFillMode = useSetting('ambientFillMode')
  const resolvedFillMode = fillMode !== undefined ? coerceAmbientFillMode(fillMode) : settingFillMode
  const opacity = ambientBarOpacity({ enabled, fullscreen, docked, reducedMotion, hasFrame, blocked, fullPage })
  const active = opacity > 0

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
    return subscribeAmbientVideo(video, canvas, 'bars', resolvedFillMode)
  }, [active, video, resolvedFillMode])

  if (docked || fullscreen) return null

  return (
    <div
      css={barsStyle}
      data-ambient-bars=''
      data-active={active ? 'true' : 'false'}
      data-ambient-fill-mode={resolvedFillMode}
      style={{
        opacity,
        '--ambient-bars-filter': resolvedFillMode === 'vivid'
          ? AMBIENT_BARS_FILTER_VIVID
          : AMBIENT_BARS_FILTER_DEFAULT,
      }}
      aria-hidden='true'
    >
      <canvas ref={canvasRef} width={AMBIENT_SAMPLE_WIDTH} height={AMBIENT_SAMPLE_HEIGHT} />
    </div>
  )
}
