import type { AmbientArea, AmbientFillMode, AmbientFilter } from '@banou/media-player/ambient'
import type { CaptionLook } from '../player/caption-style'
import type { TheaterMode } from '../player/theater'
import type { QualityPreference } from '../settings'
import type { SeekHandle } from '../theme/seek-handle'

import {
  AMBIENT_BARS_FILTER_DEFAULT,
  AMBIENT_BARS_FILTER_VIVID,
  AMBIENT_GLOW_GRID_HEIGHT,
  AMBIENT_GLOW_GRID_WIDTH,
  AMBIENT_SAMPLE_HEIGHT,
  AMBIENT_SAMPLE_WIDTH,
  ambientBarOpacity,
  ambientOpacity,
  computeAverageFrameColor,
  detectSymmetricBarCrop,
  downsampleForGlow,
  drawAmbientFrame,
} from '@banou/media-player/ambient'
import { css } from '@emotion/react'
import { AudioLines, Captions, CaptionsOff, Maximize, Minimize, Pause, Play, ThumbsDown, ThumbsUp } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'

import { useReducedMotion } from '../player/ambient-glow'
import {
  AMBIENT_AREA_OPTIONS,
  AMBIENT_FILL_MODE_OPTIONS,
  coerceAmbientArea,
  coerceAmbientFillMode,
  coerceAmbientSpread,
  computeAmbientGlowVars,
  formatAmbientFilter,
  resolveWatchAmbientSurface,
} from '../player/ambient-options'
import { captionDeclarations } from '../player/caption-style'
import { resolvePreviewCaptions, resolvePreviewQuality } from '../player/playback-preview'
import { coerceMaxRate, toRate } from '../player/rates'
import { SeekKnob } from '../player/seek-knob'
import { coerceTheaterMode, THEATER_MODES } from '../player/theater'
import { DEFAULT_SETTINGS } from '../settings'

const PREVIEW_SCALE = 0.25

const previewCss = css`
  display: flex;
  flex-direction: column;
  gap: 0.8rem;
  width: 100%;
  min-width: 0;
  padding: 1.2rem;
  border: 1px solid var(--border-subtle);
  border-radius: 1rem;
  background: var(--bg-subtle);

  .preview-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.8rem;
    flex-wrap: wrap;
  }

  .preview-title {
    font-size: 1.3rem;
    font-weight: 600;
    color: var(--text-primary);
  }

  .preview-summary {
    font-size: 1.15rem;
    font-variant-numeric: tabular-nums;
    color: var(--text-secondary);
    text-align: right;
  }

  .viewport {
    position: relative;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    min-height: 19.2rem;
    height: auto;
    border: 1px solid var(--border-subtle);
    border-radius: 0.8rem;
    background: var(--bg-base);
    color: var(--text-primary);
  }

  .viewport[data-theater-mode='fullscreen'],
  .viewport[data-preview-fullscreen='true'] {
    height: 19.2rem;
  }

  .mini-header,
  .mini-sidebar {
    position: relative;
    z-index: 2;
    background: var(--bg-base);
    border-color: var(--border-subtle);
    transition: background 0.15s ease, border-color 0.15s ease;
  }

  .viewport[data-full-page='true'] .mini-header,
  .viewport[data-full-page='true'] .mini-sidebar {
    background: transparent;
    border-color: transparent;
  }

  .mini-header {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    height: 2.2rem;
    padding: 0 0.8rem;
    border-bottom: 1px solid var(--border-subtle);
  }

  .mini-logo-badge {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    height: 1.15rem;
    padding: 0 0.45rem;
    border-radius: 0.3rem;
    background: var(--brand-mark, #ff0000);
    color: var(--brand-mark-ink, #ffffff);
    font-size: 0.8rem;
    font-weight: 700;
    letter-spacing: -0.02em;
    flex: none;
  }

  .mini-logo-badge[data-closes-miniplayer='true'],
  .mini-sidebar[data-closes-miniplayer='true'] {
    outline: 1px solid color-mix(in srgb, var(--accent) 70%, transparent);
    outline-offset: 1px;
  }

  .mini-pill {
    height: 0.85rem;
    border-radius: 999px;
    background: color-mix(in srgb, var(--text-primary) 16%, transparent);
  }

  .mini-pill.search {
    width: 8.4rem;
    margin-left: auto;
    margin-right: auto;
  }

  .mini-body {
    position: relative;
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: 2.6rem minmax(0, 1fr);
  }

  .viewport[data-theater-mode='theater'] .mini-body,
  .viewport[data-theater-mode='fullscreen'] .mini-body {
    grid-template-columns: minmax(0, 1fr);
  }

  .viewport[data-theater-mode='theater'] .mini-sidebar,
  .viewport[data-theater-mode='fullscreen'] .mini-sidebar,
  .viewport[data-preview-fullscreen='true'] .mini-header,
  .viewport[data-preview-fullscreen='true'] .mini-sidebar,
  .viewport[data-preview-fullscreen='true'] .mini-meta,
  .viewport[data-preview-fullscreen='true'] .mini-upnext {
    display: none;
  }

  .viewport[data-preview-fullscreen='true'] .mini-body {
    grid-template-columns: minmax(0, 1fr);
    height: 100%;
  }

  .mini-sidebar {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
    padding: 0.7rem 0.5rem;
    border-right: 1px solid var(--border-subtle);
  }

  .mini-rail-bar {
    height: 0.55rem;
    border-radius: 999px;
    background: color-mix(in srgb, var(--text-primary) 16%, transparent);
  }

  .mini-content {
    position: relative;
    z-index: 1;
    display: grid;
    grid-template-columns: minmax(0, 1fr) 5.6rem;
    gap: 0.7rem;
    padding: 0.9rem;
    align-items: start;
    min-height: 100%;
    height: auto;
  }

  .viewport[data-theater-mode='theater'] .mini-content {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto auto;
    gap: 0.6rem;
    padding: 0;
  }

  .viewport[data-theater-mode='fullscreen'] .mini-content {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
    height: 100%;
    padding: 0;
  }

  .viewport[data-preview-fullscreen='true'] .mini-content {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
    height: 100%;
    padding: 0;
  }

  .mini-stage-wrap {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 0.55rem;
    min-width: 0;
  }

  .viewport[data-theater-mode='fullscreen'] .mini-stage-wrap,
  .viewport[data-preview-fullscreen='true'] .mini-stage-wrap {
    height: 100%;
  }

  .mini-player-box {
    position: relative;
    aspect-ratio: 16 / 9;
    border-radius: 0.5rem;
  }

  .viewport[data-theater-mode='theater'] .mini-player-box {
    aspect-ratio: auto;
    height: 10.6rem;
    border-radius: 0;
  }

  .viewport[data-theater-mode='fullscreen'] .mini-player-box,
  .viewport[data-preview-fullscreen='true'] .mini-player-box {
    aspect-ratio: auto;
    height: 100%;
    border-radius: 0;
  }

  .mini-frame {
    position: relative;
    z-index: 2;
    width: 100%;
    height: 100%;
    overflow: hidden;
    border-radius: 0.5rem;
    border: 1px solid var(--border-subtle);
    background: #000000;
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.35);
    transition: background 0.15s ease;
  }

  .viewport[data-theater-mode='theater'] .mini-frame,
  .viewport[data-theater-mode='fullscreen'] .mini-frame,
  .viewport[data-preview-fullscreen='true'] .mini-frame {
    border-radius: 0;
    border-left: none;
    border-right: none;
  }

  .viewport[data-preview-fullscreen='true'] .mini-frame {
    border: none;
  }

  .mini-frame[data-ambient-seamless='true'] {
    background: transparent;
    border-color: color-mix(in srgb, var(--text-primary) 16%, transparent);
    box-shadow: none;
  }

  .mini-bars {
    position: absolute;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
    transition: opacity 0.18s ease;
    mask-image: linear-gradient(90deg, rgba(0, 0, 0, 0.88) 0%, rgba(0, 0, 0, 1) 10%, rgba(0, 0, 0, 1) 90%, rgba(0, 0, 0, 0.88) 100%);
    -webkit-mask-image: linear-gradient(90deg, rgba(0, 0, 0, 0.88) 0%, rgba(0, 0, 0, 1) 10%, rgba(0, 0, 0, 1) 90%, rgba(0, 0, 0, 0.88) 100%);
  }

  .mini-bars canvas {
    position: absolute;
    top: -1rem;
    left: -1rem;
    display: block;
    width: calc(100% + 2rem);
    height: calc(100% + 2rem);
    filter: var(--ambient-preview-bars-filter);
    transform: translateZ(0);
  }

  .mini-video-canvas {
    position: relative;
    z-index: 1;
    display: block;
    width: 75%;
    height: 100%;
    margin: 0 auto;
  }

  .mini-annotations {
    position: absolute;
    top: 0.45rem;
    left: 0.45rem;
    z-index: 3;
    padding: 0.15rem 0.45rem;
    border-radius: 0.35rem;
    background: rgba(15, 15, 15, 0.78);
    color: #ffffff;
    font-size: 0.85rem;
    font-weight: 500;
    line-height: 1.25;
    pointer-events: none;
  }

  .mini-quality-tag {
    position: absolute;
    top: 0.45rem;
    right: 0.45rem;
    z-index: 3;
    padding: 0.15rem 0.45rem;
    border-radius: 0.35rem;
    background: rgba(15, 15, 15, 0.78);
    color: #ffffff;
    font-size: 0.85rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    line-height: 1.25;
    pointer-events: none;
  }

  .mini-caption-stage {
    position: absolute;
    left: 0.6rem;
    right: 0.6rem;
    bottom: 2.35rem;
    z-index: 3;
    display: flex;
    justify-content: center;
    pointer-events: none;
    font-size: 0.9rem;
    line-height: 1.25;
    text-align: center;
  }

  .mini-caption-cue {
    display: inline-block;
    max-width: 96%;
    padding: 0.15rem 0.45rem;
    border-radius: 0.25rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .mini-chrome {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 3;
    padding: 0.6rem 0.55rem 0.35rem;
    background: linear-gradient(to top, rgba(0, 0, 0, 0.78) 0%, transparent 100%);
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
  }

  .mini-scrubber {
    position: relative;
    height: 0.25rem;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.28);
  }

  .mini-played {
    position: absolute;
    inset: 0 auto 0 0;
    width: 44%;
    border-radius: 999px;
    background: var(--brand-red, #ff0033);
  }

  .mini-sponsor-segment {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 56%;
    width: 16%;
    border-radius: 999px;
  }

  .mini-knob {
    position: absolute;
    top: 50%;
    left: 44%;
    transform: translate(-50%, -50%) scale(0.72);
  }

  .mini-controls-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.4rem;
    color: #ffffff;
    font-size: 0.85rem;
    line-height: 1;
  }

  .mini-controls-left,
  .mini-controls-right {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    min-width: 0;
  }

  .mini-ctrl-btn {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 1.6rem;
    height: 1.6rem;
    padding: 0 0.25rem;
    border: none;
    border-radius: 0.3rem;
    background: transparent;
    color: #ffffff;
    font: inherit;
    cursor: pointer;
  }

  .mini-ctrl-btn:hover {
    background: rgba(255, 255, 255, 0.16);
  }

  .mini-ctrl-btn:focus-visible {
    outline: 2px solid var(--accent-focus, #3ea6ff);
    outline-offset: 1px;
  }

  .mini-ctrl-btn[data-active='true']::after {
    content: '';
    position: absolute;
    left: 0.2rem;
    right: 0.2rem;
    bottom: 0.05rem;
    height: 2px;
    border-radius: 1px;
    background: var(--brand-red, #ff0033);
  }

  .mini-speed-pill {
    padding: 0.15rem 0.35rem;
    border-radius: 0.25rem;
    background: rgba(255, 255, 255, 0.16);
    color: #ffffff;
    font-size: 0.8rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }

  .mini-stable-pill {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--accent, #3ea6ff);
  }

  .mini-autoplay-pill {
    display: inline-flex;
    align-items: center;
    width: 1.8rem;
    height: 0.9rem;
    padding: 0.1rem;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.32);
  }

  .mini-autoplay-dot {
    width: 0.7rem;
    height: 0.7rem;
    border-radius: 50%;
    background: #ffffff;
    transform: translateX(0);
    transition: transform 0.12s ease;
  }

  .mini-autoplay-pill[data-preview-autoplay='on'] {
    background: color-mix(in srgb, var(--accent, #3ea6ff) 75%, rgba(255, 255, 255, 0.3));
  }

  .mini-autoplay-pill[data-preview-autoplay='on'] .mini-autoplay-dot {
    transform: translateX(0.9rem);
  }

  .mini-badge-pill {
    padding: 0.1rem 0.3rem;
    border-radius: 0.2rem;
    background: var(--brand-red, #ff0033);
    color: #ffffff;
    font-size: 0.75rem;
    font-weight: 700;
    line-height: 1.1;
  }

  .mini-meta {
    position: relative;
    z-index: 2;
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
  }

  .viewport[data-theater-mode='theater'] .mini-meta {
    padding: 0 1.2rem;
  }

  .viewport[data-theater-mode='fullscreen'] .mini-meta,
  .viewport[data-theater-mode='fullscreen'] .mini-upnext {
    display: none;
  }

  .mini-line {
    height: 0.6rem;
    border-radius: 999px;
    background: color-mix(in srgb, var(--text-primary) 16%, transparent);
  }

  .mini-line.title {
    width: 78%;
    height: 0.75rem;
    background: color-mix(in srgb, var(--text-primary) 26%, transparent);
  }

  .mini-actions {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    flex-wrap: wrap;
  }

  .mini-action {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    height: 1.35rem;
    padding: 0 0.55rem;
    border-radius: 999px;
    background: var(--bg-chip);
    border: 1px solid transparent;
    color: var(--text-primary);
    font-size: 0.85rem;
    font-weight: 500;
  }

  .mini-action.primary {
    background: var(--bg-inverse);
    color: var(--text-inverse);
  }

  .mini-like-pill {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
  }

  .mini-like-divider {
    width: 1px;
    height: 0.8rem;
    background: var(--border-subtle);
  }

  .viewport[data-full-page='true'] .mini-action {
    background: transparent;
    color: var(--text-primary);
    border-color: var(--ambient-glass-border, rgba(255, 255, 255, 0.28));
  }

  .viewport[data-full-page='true'] .mini-action.primary {
    border-color: var(--text-primary);
  }

  .mini-upnext {
    position: relative;
    z-index: 2;
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
  }

  .viewport[data-theater-mode='theater'] .mini-upnext {
    display: none;
  }

  .mini-chips {
    display: flex;
    gap: 0.35rem;
  }

  .mini-chip {
    height: 0.85rem;
    flex: 1;
    border-radius: 0.35rem;
    background: var(--bg-chip);
    border: 1px solid transparent;
  }

  .mini-chip.active {
    background: var(--bg-inverse);
  }

  .viewport[data-full-page='true'] .mini-chip {
    background: transparent;
    border-color: var(--ambient-glass-border, rgba(255, 255, 255, 0.28));
  }

  .viewport[data-full-page='true'] .mini-chip.active {
    border-color: var(--text-primary);
    border-width: 1.5px;
  }

  .mini-rec {
    height: 2rem;
    border-radius: 0.35rem;
    background: color-mix(in srgb, var(--text-primary) 12%, transparent);
  }

  .preview-readout {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem;
    flex-wrap: wrap;
    font-size: 1.15rem;
    color: var(--text-secondary);
  }

  .preview-readout span {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  @media (max-width: 520px) {
    .viewport {
      min-height: 16.5rem;
      height: auto;
    }

    .viewport[data-theater-mode='fullscreen'],
    .viewport[data-preview-fullscreen='true'] {
      height: 16.5rem;
    }

    .mini-content {
      grid-template-columns: minmax(0, 1fr);
      padding: 0.9rem;
    }

    .mini-upnext {
      display: none;
    }
  }
`

const miniGlowCss = css`
  pointer-events: none;
  position: absolute;
  z-index: 0;
  overflow: hidden;
  border-radius: 0.8rem;
  opacity: calc(var(--ambient-preview-opacity, 0.72) * var(--ambient-theme-scale, 1));
  transition: opacity 0.2s ease;
  mask-composite: intersect;
  -webkit-mask-composite: source-in;

  canvas {
    position: absolute;
    top: calc(-1 * var(--ambient-preview-bleed, 0px));
    left: calc(-1 * var(--ambient-preview-bleed, 0px));
    display: block;
    width: calc(100% + 2 * var(--ambient-preview-bleed, 0px));
    height: calc(100% + 2 * var(--ambient-preview-bleed, 0px));
    filter: var(--ambient-preview-filter);
    transform: translateZ(0);
  }
`

const scaleCssRem = (value: string, factor: number): string => {
  const match = /^(-?\d+(?:\.\d+)?)rem$/.exec(value)
  if (!match) return value
  return `${(Number(match[1]) * factor).toFixed(2)}rem`
}

// The preview paints once per setting change, so its CSS blur costs nothing and stays in every browser.
const scaleBlurFilter = (filter: AmbientFilter, factor: number): string =>
  formatAmbientFilter({ ...filter, blurUnits: Math.max(0.75, filter.blurUnits * factor) })

const paintSceneOnCanvas = (canvas: HTMLCanvasElement, rasterScale: number) => {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const w = canvas.width
  const h = canvas.height

  const sourceW = Math.max(8, Math.round(w * rasterScale))
  const sourceH = Math.max(5, Math.round(h * rasterScale))
  const source = rasterScale < 0.99 ? document.createElement('canvas') : canvas
  source.width = sourceW
  source.height = sourceH
  const drawCtx = source === canvas ? ctx : source.getContext('2d')
  if (!drawCtx) return

  drawCtx.clearRect(0, 0, sourceW, sourceH)
  const base = drawCtx.createLinearGradient(0, 0, sourceW, sourceH)
  base.addColorStop(0, '#0f766e')
  base.addColorStop(0.5, '#3b2466')
  base.addColorStop(1, '#9d174d')
  drawCtx.fillStyle = base
  drawCtx.fillRect(0, 0, sourceW, sourceH)

  const addSpot = (cx: number, cy: number, r: number, color: string) => {
    const gradient = drawCtx.createRadialGradient(cx, cy, 0, cx, cy, r)
    gradient.addColorStop(0, color)
    gradient.addColorStop(1, 'rgba(0, 0, 0, 0)')
    drawCtx.fillStyle = gradient
    drawCtx.fillRect(0, 0, sourceW, sourceH)
  }
  addSpot(sourceW * 0.18, sourceH * 0.38, sourceW * 0.52, 'rgba(45, 212, 191, 0.95)')
  addSpot(sourceW * 0.84, sourceH * 0.28, sourceW * 0.5, 'rgba(251, 146, 60, 0.94)')
  addSpot(sourceW * 0.72, sourceH * 0.84, sourceW * 0.52, 'rgba(236, 72, 153, 0.92)')

  if (source !== canvas) {
    ctx.clearRect(0, 0, w, h)
    ctx.imageSmoothingEnabled = true
    ctx.drawImage(source, 0, 0, w, h)
  }
}

export type AmbientPreviewProps = {
  ambientMode?: boolean
  area: AmbientArea
  spread: number
  fillMode: AmbientFillMode
  theater?: TheaterMode
  quality?: QualityPreference
  autoplay?: boolean
  stableVolume?: boolean
  annotations?: boolean
  showDislikes?: boolean
  skipSponsors?: boolean
  sponsorColor?: string
  logoClosesMiniplayer?: boolean
  playbackRate?: number
  maxPlaybackRate?: number
  captionsEnabled?: boolean
  captionsLanguage?: string
  captionsSkipLanguages?: readonly string[]
  captionLook?: CaptionLook
  seekHandle?: SeekHandle
}

/** Reactive Watch preview rendered with the real AmbientGlow, AmbientBars, Quality, Speed, Theater, and Captions rules. */
export const AmbientPreview = ({
  ambientMode = DEFAULT_SETTINGS.ambientMode,
  area,
  spread,
  fillMode,
  theater = DEFAULT_SETTINGS.theater,
  quality = DEFAULT_SETTINGS.quality,
  autoplay = DEFAULT_SETTINGS.autoplay,
  stableVolume = DEFAULT_SETTINGS.stableVolume,
  annotations = DEFAULT_SETTINGS.annotations,
  showDislikes = DEFAULT_SETTINGS.showDislikes,
  skipSponsors = DEFAULT_SETTINGS.skipSponsors,
  sponsorColor = DEFAULT_SETTINGS.sponsorColor,
  logoClosesMiniplayer = DEFAULT_SETTINGS.logoClosesMiniplayer,
  playbackRate = DEFAULT_SETTINGS.playbackRate,
  maxPlaybackRate = DEFAULT_SETTINGS.maxPlaybackRate,
  captionsEnabled = DEFAULT_SETTINGS.captionsEnabled,
  captionsLanguage = DEFAULT_SETTINGS.captionsLanguage,
  captionsSkipLanguages = DEFAULT_SETTINGS.captionsSkipLanguages,
  captionLook,
  seekHandle = DEFAULT_SETTINGS.seekHandle,
}: AmbientPreviewProps) => {
  const safeArea = coerceAmbientArea(area)
  const safeSpread = coerceAmbientSpread(spread)
  const safeFill = coerceAmbientFillMode(fillMode)
  const safeTheater = coerceTheaterMode(theater)
  const safeMaxRate = coerceMaxRate(maxPlaybackRate)
  const effectiveRate = toRate(playbackRate, safeMaxRate)
  const reducedMotion = useReducedMotion()

  const [previewFullscreen, setPreviewFullscreen] = useState(false)
  const [previewPaused, setPreviewPaused] = useState(false)

  const vars = computeAmbientGlowVars(safeArea, safeSpread, safeFill, 'watch')
  const areaLabel = AMBIENT_AREA_OPTIONS.find(option => option.value === safeArea)?.label ?? safeArea
  const fillLabel = AMBIENT_FILL_MODE_OPTIONS.find(option => option.value === safeFill)?.label ?? safeFill
  const theaterLabel = THEATER_MODES.find(option => option.value === safeTheater)?.label ?? 'Default'

  const baseGlowOpacity = ambientOpacity({
    enabled: ambientMode,
    fullscreen: previewFullscreen,
    docked: false,
    reducedMotion,
  })
  const surface = resolveWatchAmbientSurface({
    ambientMode,
    ambientArea: safeArea,
    docked: false,
    inDocumentPip: false,
    fullscreen: previewFullscreen,
    reducedMotion,
    hasFrame: true,
    blocked: false,
  })
  const barsOpacity = ambientBarOpacity({
    enabled: ambientMode,
    fullscreen: previewFullscreen,
    docked: false,
    reducedMotion,
    hasFrame: true,
    blocked: false,
    fullPage: surface.fullPageBackdrop,
  })

  const glowActive = baseGlowOpacity > 0
  const isFullPage = surface.fullPageBackdrop
  const glowOpacity = glowActive ? Math.min(0.95, baseGlowOpacity * vars.opacityScale) : 0

  const qualityState = resolvePreviewQuality(quality)
  const browserLanguage = typeof navigator !== 'undefined' ? navigator.language : 'en'
  const captionsState = resolvePreviewCaptions({
    captionsEnabled,
    captionsLanguage,
    captionsSkipLanguages,
    browserLanguage,
  })

  const resolvedCaptionLook: CaptionLook = captionLook ?? {
    captionFont: DEFAULT_SETTINGS.captionFont,
    captionColor: DEFAULT_SETTINGS.captionColor,
    captionSize: DEFAULT_SETTINGS.captionSize,
    captionBackground: DEFAULT_SETTINGS.captionBackground,
    captionBackgroundOpacity: DEFAULT_SETTINGS.captionBackgroundOpacity,
    captionEdge: DEFAULT_SETTINGS.captionEdge,
    captionOpacity: DEFAULT_SETTINGS.captionOpacity,
  }
  const cueCssText = captionDeclarations(resolvedCaptionLook, 11)

  const glowCanvasRef = useRef<HTMLCanvasElement>(null)
  const barsCanvasRef = useRef<HTMLCanvasElement>(null)
  const frameCanvasRef = useRef<HTMLCanvasElement>(null)

  useLayoutEffect(() => {
    const frameCanvas = frameCanvasRef.current
    const glowCanvas = glowCanvasRef.current
    const barsCanvas = barsCanvasRef.current
    if (!frameCanvas || !glowCanvas) return

    paintSceneOnCanvas(frameCanvas, qualityState.rasterScale)
    const frameCtx = frameCanvas.getContext('2d', { willReadFrequently: true })
    const glowCtx = glowCanvas.getContext('2d')
    if (!frameCtx || !glowCtx) return

    const pixels = frameCtx.getImageData(0, 0, AMBIENT_SAMPLE_WIDTH, AMBIENT_SAMPLE_HEIGHT).data
    const crop = detectSymmetricBarCrop(pixels, AMBIENT_SAMPLE_WIDTH, AMBIENT_SAMPLE_HEIGHT)
    const averageColor = computeAverageFrameColor(pixels, AMBIENT_SAMPLE_WIDTH, AMBIENT_SAMPLE_HEIGHT, crop)

    const gridCanvas = document.createElement('canvas')
    gridCanvas.width = AMBIENT_GLOW_GRID_WIDTH
    gridCanvas.height = AMBIENT_GLOW_GRID_HEIGHT
    const gridCtx = gridCanvas.getContext('2d')
    if (gridCtx) {
      const gridPixels = downsampleForGlow(pixels, AMBIENT_SAMPLE_WIDTH, AMBIENT_SAMPLE_HEIGHT, crop)
      const imageData = new ImageData(new Uint8ClampedArray(gridPixels), AMBIENT_GLOW_GRID_WIDTH, AMBIENT_GLOW_GRID_HEIGHT)
      gridCtx.putImageData(imageData, 0, 0)
      const glowRect = { x: 0, y: 0, width: AMBIENT_SAMPLE_WIDTH, height: AMBIENT_SAMPLE_HEIGHT }
      drawAmbientFrame(glowCtx, gridCanvas, AMBIENT_GLOW_GRID_WIDTH, AMBIENT_GLOW_GRID_HEIGHT, AMBIENT_SAMPLE_WIDTH, AMBIENT_SAMPLE_HEIGHT, glowRect, undefined, safeFill, averageColor, true)
    }

    const barsCtx = barsCanvas?.getContext('2d')
    if (barsCtx) {
      const barsRect = { x: 4, y: 0, width: AMBIENT_SAMPLE_WIDTH - 8, height: AMBIENT_SAMPLE_HEIGHT }
      drawAmbientFrame(barsCtx, frameCanvas, AMBIENT_SAMPLE_WIDTH, AMBIENT_SAMPLE_HEIGHT, AMBIENT_SAMPLE_WIDTH, AMBIENT_SAMPLE_HEIGHT, barsRect, crop, safeFill, averageColor, true)
    }
  }, [safeFill, safeArea, safeSpread, qualityState.rasterScale, ambientMode, previewFullscreen, safeTheater])

  const glowFilter = scaleBlurFilter(vars.filterSpec, PREVIEW_SCALE)
  const barsFilter = scaleBlurFilter(
    safeFill === 'vivid' ? AMBIENT_BARS_FILTER_VIVID : AMBIENT_BARS_FILTER_DEFAULT,
    PREVIEW_SCALE,
  )

  const glowStyle = {
    top: isFullPage ? '0px' : scaleCssRem(vars.top, PREVIEW_SCALE),
    right: isFullPage ? '0px' : scaleCssRem(vars.right, PREVIEW_SCALE),
    bottom: isFullPage ? '0px' : scaleCssRem(vars.bottom, PREVIEW_SCALE),
    left: isFullPage ? '0px' : scaleCssRem(vars.left, PREVIEW_SCALE),
    maskImage: vars.mask === 'none' ? undefined : vars.mask,
    WebkitMaskImage: vars.mask === 'none' ? undefined : vars.mask,
    '--ambient-preview-bleed': scaleCssRem(vars.bleed, PREVIEW_SCALE),
    '--ambient-preview-opacity': String(glowOpacity),
    '--ambient-preview-filter': glowFilter,
  }

  const glowElement = (
    <div
      css={miniGlowCss}
      className='mini-glow'
      aria-hidden='true'
      data-ambient-preview-glow={isFullPage ? 'full-page' : 'stage'}
      data-active={glowActive ? 'true' : 'false'}
      style={glowStyle}
    >
      <canvas ref={glowCanvasRef} width={AMBIENT_SAMPLE_WIDTH} height={AMBIENT_SAMPLE_HEIGHT} />
    </div>
  )

  const summaryText = previewFullscreen
    ? 'Fullscreen preview (glow off)'
    : ambientMode
      ? `${areaLabel} · ${safeSpread}% · ${fillLabel}`
      : `Glow off · ${theaterLabel}`

  return (
    <div
      css={previewCss}
      data-ambient-preview='true'
      data-ambient-mode={ambientMode ? 'true' : 'false'}
      data-ambient-area={safeArea}
      data-ambient-spread={String(safeSpread)}
      data-ambient-fill-mode={safeFill}
      data-theater-mode={safeTheater}
      data-preview-fullscreen={previewFullscreen ? 'true' : 'false'}
      data-preview-quality={qualityState.valueLabel}
      data-preview-speed={`${effectiveRate}x`}
      data-preview-autoplay={autoplay ? 'on' : 'off'}
      data-preview-stable-volume={stableVolume ? 'true' : 'false'}
      data-preview-annotations={annotations ? 'true' : 'false'}
      data-preview-show-dislikes={showDislikes ? 'true' : 'false'}
      data-preview-skip-sponsors={skipSponsors ? 'true' : 'false'}
      data-preview-logo-closes-miniplayer={logoClosesMiniplayer ? 'true' : 'false'}
      data-preview-captions-state={captionsState.status}
    >
      <div className='preview-head'>
        <span className='preview-title'>Live preview</span>
        <span className='preview-summary' data-preview-summary='true'>{summaryText}</span>
      </div>
      <div
        className='viewport'
        data-full-page={isFullPage ? 'true' : undefined}
        data-theater-mode={safeTheater}
        data-preview-fullscreen={previewFullscreen ? 'true' : 'false'}
      >
        {isFullPage ? glowElement : undefined}
        <div className='mini-header'>
          <span
            className='mini-logo-badge'
            data-closes-miniplayer={logoClosesMiniplayer ? 'true' : 'false'}
            title={logoClosesMiniplayer ? 'Navigation closes miniplayer' : 'FTube home'}
          >
            FTube
          </span>
          <span className='mini-pill search' />
        </div>
        <div className='mini-body'>
          <div
            className='mini-sidebar'
            data-closes-miniplayer={logoClosesMiniplayer ? 'true' : 'false'}
            title={logoClosesMiniplayer ? 'Navigation closes miniplayer' : undefined}
          >
            <span className='mini-rail-bar' />
            <span className='mini-rail-bar' />
            <span className='mini-rail-bar' />
          </div>
          <div className='mini-content'>
            <div className='mini-stage-wrap'>
              <div className='mini-player-box'>
                {isFullPage ? undefined : glowElement}
                <div
                  className='mini-frame'
                  data-ambient-seamless={surface.seamlessSurface ? 'true' : undefined}
                >
                  <div
                    className='mini-bars'
                    data-ambient-preview-bars='true'
                    data-active={barsOpacity > 0 ? 'true' : 'false'}
                    style={{
                      opacity: barsOpacity,
                      '--ambient-preview-bars-filter': barsFilter,
                    }}
                  >
                    <canvas ref={barsCanvasRef} width={AMBIENT_SAMPLE_WIDTH} height={AMBIENT_SAMPLE_HEIGHT} />
                  </div>
                  <canvas
                    ref={frameCanvasRef}
                    className='mini-video-canvas'
                    data-ambient-preview-frame='true'
                    width={AMBIENT_SAMPLE_WIDTH}
                    height={AMBIENT_SAMPLE_HEIGHT}
                  />
                  {annotations
                    ? <span className='mini-annotations' data-preview-annotations-badge='true'>Chapter 2</span>
                    : undefined}
                  <span className='mini-quality-tag' data-preview-quality-label='true'>
                    {qualityState.detailLabel}
                  </span>
                  {captionsState.status === 'on'
                    ? (
                      <div className='mini-caption-stage'>
                        <span
                          className='mini-caption-cue'
                          data-preview-caption-cue='true'
                          data-preview-caption-lang={captionsState.languageCode}
                          style={cueCssText}
                        >
                          {captionsState.cueText}
                        </span>
                      </div>
                    )
                    : undefined}
                  <div className='mini-chrome'>
                    <div className='mini-scrubber'>
                      <div className='mini-played' />
                      {skipSponsors
                        ? (
                          <div
                            className='mini-sponsor-segment'
                            data-preview-sponsor-segment='true'
                            style={{ backgroundColor: sponsorColor }}
                          />
                        )
                        : undefined}
                      <SeekKnob handle={seekHandle} className='mini-knob' size={10} />
                    </div>
                    <div className='mini-controls-row'>
                      <div className='mini-controls-left'>
                        <button
                          type='button'
                          className='mini-ctrl-btn'
                          aria-label={previewPaused ? 'Play preview' : 'Pause preview'}
                          aria-pressed={!previewPaused}
                          onClick={() => setPreviewPaused(value => !value)}
                        >
                          {previewPaused
                            ? <Play size={11} fill='currentColor' strokeWidth={0} aria-hidden='true' />
                            : <Pause size={11} fill='currentColor' strokeWidth={0} aria-hidden='true' />}
                        </button>
                        <span className='mini-speed-pill' data-preview-speed-label='true'>
                          {`${effectiveRate}x`}
                        </span>
                        {stableVolume
                          ? (
                            <span
                              className='mini-stable-pill'
                              data-preview-stable-volume-badge='true'
                              title='Stable Volume on'
                              aria-label='Stable Volume on'
                            >
                              <AudioLines size={11} strokeWidth={2.2} aria-hidden='true' />
                            </span>
                          )
                          : undefined}
                      </div>
                      <div className='mini-controls-right'>
                        <span
                          className='mini-autoplay-pill'
                          data-preview-autoplay={autoplay ? 'on' : 'off'}
                          title={autoplay ? 'Autoplay on' : 'Autoplay off'}
                          aria-hidden='true'
                        >
                          <span className='mini-autoplay-dot' />
                        </span>
                        <span
                          className='mini-ctrl-btn'
                          data-preview-cc='true'
                          data-active={captionsState.status === 'on' ? 'true' : undefined}
                          title={`Captions: ${captionsState.displayLabel}`}
                          aria-hidden='true'
                        >
                          {captionsState.status === 'on'
                            ? <Captions size={12} strokeWidth={2} />
                            : <CaptionsOff size={12} strokeWidth={2} />}
                        </span>
                        {qualityState.badge
                          ? (
                            <span className='mini-badge-pill' data-preview-quality-badge={qualityState.badge}>
                              {qualityState.badge}
                            </span>
                          )
                          : undefined}
                        <button
                          type='button'
                          className='mini-ctrl-btn'
                          data-preview-fullscreen-toggle='true'
                          aria-label={previewFullscreen ? 'Exit preview fullscreen' : 'Enter preview fullscreen'}
                          aria-pressed={previewFullscreen}
                          onClick={() => setPreviewFullscreen(value => !value)}
                        >
                          {previewFullscreen
                            ? <Minimize size={11} strokeWidth={2} aria-hidden='true' />
                            : <Maximize size={11} strokeWidth={2} aria-hidden='true' />}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
              <div className='mini-meta'>
                <span className='mini-line title' />
                <div className='mini-actions'>
                  <span className='mini-action primary'>Subscribe</span>
                  <span className='mini-action mini-like-pill' data-preview-like-pill='true'>
                    <ThumbsUp size={10} strokeWidth={2} aria-hidden='true' />
                    <span>12K</span>
                    <span className='mini-like-divider' aria-hidden='true' />
                    <ThumbsDown size={10} strokeWidth={2} aria-hidden='true' />
                    {showDislikes ? <span data-preview-dislike-count='true'>140</span> : undefined}
                  </span>
                </div>
              </div>
            </div>
            <div className='mini-upnext'>
              <div className='mini-chips'>
                <span className='mini-chip active' />
                <span className='mini-chip' />
              </div>
              <div className='mini-rec' />
              <div className='mini-rec' />
              <div className='mini-rec' />
            </div>
          </div>
        </div>
      </div>
      <div className='preview-readout' data-preview-status='true'>
        <span>{`${theaterLabel} · Captions: ${captionsState.displayLabel}`}</span>
        <span>{`${autoplay ? 'Autoplay on' : 'Autoplay off'}${skipSponsors ? ' · Sponsor skip on' : ''}`}</span>
      </div>
    </div>
  )
}
