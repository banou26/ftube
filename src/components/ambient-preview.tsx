import type { AmbientArea, AmbientFillMode, AmbientFilter } from '../player/ambient-options'

import { css } from '@emotion/react'
import { useLayoutEffect, useRef } from 'preact/hooks'

import {
  AMBIENT_BAR_OPACITY,
  AMBIENT_BARS_FILTER_DEFAULT,
  AMBIENT_BARS_FILTER_VIVID,
  AMBIENT_GLOW_GRID_HEIGHT,
  AMBIENT_GLOW_GRID_WIDTH,
  AMBIENT_OPACITY,
  AMBIENT_SAMPLE_HEIGHT,
  AMBIENT_SAMPLE_WIDTH,
  computeAverageFrameColor,
  detectSymmetricBarCrop,
  downsampleForGlow,
  drawAmbientFrame,
} from '../player/ambient-glow'
import {
  AMBIENT_AREA_OPTIONS,
  AMBIENT_FILL_MODE_OPTIONS,
  coerceAmbientArea,
  coerceAmbientFillMode,
  coerceAmbientSpread,
  computeAmbientGlowVars,
  formatAmbientFilter,
} from '../player/ambient-options'

const PREVIEW_SCALE = 0.25

const previewCss = css`
  display: flex;
  flex-direction: column;
  gap: 0.8rem;
  max-width: 42rem;
  padding: 1.2rem;
  border: 1px solid var(--border-subtle);
  border-radius: 1rem;
  background: var(--bg-subtle);

  .preview-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
  }

  .preview-title {
    font-size: 1.25rem;
    font-weight: 500;
    color: var(--text-primary);
  }

  .preview-summary {
    font-size: 1.2rem;
    font-variant-numeric: tabular-nums;
    color: var(--text-secondary);
  }

  .viewport {
    position: relative;
    overflow: hidden;
    height: 17.5rem;
    border: 1px solid var(--border-subtle);
    border-radius: 0.8rem;
    background: var(--bg-base);
    color: var(--text-primary);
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

  .mini-pill {
    height: 0.9rem;
    border-radius: 999px;
    background: color-mix(in srgb, var(--text-primary) 18%, transparent);
  }

  .mini-pill.short {
    width: 3.4rem;
  }

  .mini-pill.search {
    width: 9rem;
    margin-left: auto;
    margin-right: auto;
  }

  .mini-body {
    position: relative;
    display: grid;
    grid-template-columns: 3.2rem minmax(0, 1fr);
    height: calc(100% - 2.2rem);
  }

  .mini-sidebar {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    padding: 0.8rem 0.6rem;
    border-right: 1px solid var(--border-subtle);
  }

  .mini-rail-bar {
    height: 0.6rem;
    border-radius: 999px;
    background: color-mix(in srgb, var(--text-primary) 16%, transparent);
  }

  .mini-content {
    position: relative;
    z-index: 1;
    display: grid;
    grid-template-columns: minmax(0, 1fr) 6.2rem;
    gap: 0.9rem;
    padding: 1.2rem 1.6rem 1.2rem;
    align-items: start;
  }

  .mini-stage-wrap {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 0.65rem;
  }

  .mini-player-box {
    position: relative;
    aspect-ratio: 16 / 9;
    border-radius: 0.5rem;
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
  }

  .mini-bars {
    position: absolute;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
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

  .mini-scrubber {
    position: absolute;
    z-index: 2;
    left: 0.6rem;
    right: 0.6rem;
    bottom: 0.45rem;
    height: 0.25rem;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.28);
    overflow: hidden;
  }

  .mini-scrubber::before {
    content: '';
    display: block;
    width: 44%;
    height: 100%;
    background: #ff4e45;
  }

  .mini-meta {
    position: relative;
    z-index: 2;
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
  }

  .mini-line {
    height: 0.65rem;
    border-radius: 999px;
    background: color-mix(in srgb, var(--text-primary) 16%, transparent);
  }

  .mini-line.title {
    width: 78%;
    height: 0.8rem;
    background: color-mix(in srgb, var(--text-primary) 26%, transparent);
  }

  .mini-actions {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }

  .mini-action {
    height: 0.95rem;
    width: 2.2rem;
    border-radius: 999px;
    background: var(--bg-chip);
    border: 1px solid transparent;
  }

  .mini-action.primary {
    width: 3rem;
    background: var(--bg-inverse);
  }

  .viewport[data-full-page='true'] .mini-action {
    background: transparent;
    border-color: color-mix(in srgb, var(--text-primary) 28%, transparent);
  }

  .viewport[data-full-page='true'] .mini-action.primary {
    border-color: var(--text-primary);
  }

  .mini-upnext {
    position: relative;
    z-index: 2;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }

  .mini-chips {
    display: flex;
    gap: 0.35rem;
  }

  .mini-chip {
    height: 0.9rem;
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
    border-color: color-mix(in srgb, var(--text-primary) 28%, transparent);
  }

  .viewport[data-full-page='true'] .mini-chip.active {
    border-color: var(--text-primary);
    border-width: 1.5px;
  }

  .mini-rec {
    height: 2.1rem;
    border-radius: 0.35rem;
    background: color-mix(in srgb, var(--text-primary) 12%, transparent);
  }

  @media (max-width: 520px) {
    .viewport {
      height: 15rem;
    }

    .mini-content {
      grid-template-columns: minmax(0, 1fr);
      padding: 1.2rem;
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
  formatAmbientFilter({ ...filter, blurRem: Math.max(0.75, filter.blurRem * factor) })

const paintPreviewSample = (canvas: HTMLCanvasElement) => {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const w = canvas.width
  const h = canvas.height
  ctx.clearRect(0, 0, w, h)
  const base = ctx.createLinearGradient(0, 0, w, h)
  base.addColorStop(0, '#0f766e')
  base.addColorStop(0.5, '#3b2466')
  base.addColorStop(1, '#9d174d')
  ctx.fillStyle = base
  ctx.fillRect(0, 0, w, h)

  const addSpot = (cx: number, cy: number, r: number, color: string) => {
    const gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, r)
    gradient.addColorStop(0, color)
    gradient.addColorStop(1, 'rgba(0, 0, 0, 0)')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, w, h)
  }
  addSpot(w * 0.18, h * 0.38, w * 0.52, 'rgba(45, 212, 191, 0.95)')
  addSpot(w * 0.84, h * 0.28, w * 0.5, 'rgba(251, 146, 60, 0.94)')
  addSpot(w * 0.72, h * 0.84, w * 0.52, 'rgba(236, 72, 153, 0.92)')
}

/** Reactive miniature Watch page preview rendered with the real AmbientGlow and AmbientBars pipeline. */
export const AmbientPreview = (
  { area, spread, fillMode }: {
    area: AmbientArea
    spread: number
    fillMode: AmbientFillMode
  },
) => {
  const safeArea = coerceAmbientArea(area)
  const safeSpread = coerceAmbientSpread(spread)
  const safeFill = coerceAmbientFillMode(fillMode)
  const vars = computeAmbientGlowVars(safeArea, safeSpread, safeFill, 'watch')

  const areaLabel = AMBIENT_AREA_OPTIONS.find(option => option.value === safeArea)?.label ?? safeArea
  const fillLabel = AMBIENT_FILL_MODE_OPTIONS.find(option => option.value === safeFill)?.label ?? safeFill

  const isFullPage = safeArea === 'full-page'
  const glowCanvasRef = useRef<HTMLCanvasElement>(null)
  const barsCanvasRef = useRef<HTMLCanvasElement>(null)
  const frameCanvasRef = useRef<HTMLCanvasElement>(null)

  useLayoutEffect(() => {
    const frameCanvas = frameCanvasRef.current
    const glowCanvas = glowCanvasRef.current
    const barsCanvas = barsCanvasRef.current
    if (!frameCanvas || !glowCanvas) return

    paintPreviewSample(frameCanvas)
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
  }, [safeFill, safeArea, safeSpread])

  const glowOpacity = Math.min(0.95, AMBIENT_OPACITY * vars.opacityScale)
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
      style={glowStyle}
    >
      <canvas ref={glowCanvasRef} width={AMBIENT_SAMPLE_WIDTH} height={AMBIENT_SAMPLE_HEIGHT} />
    </div>
  )

  return (
    <div
      css={previewCss}
      data-ambient-preview='true'
      data-ambient-area={safeArea}
      data-ambient-spread={String(safeSpread)}
      data-ambient-fill-mode={safeFill}
    >
      <div className='preview-head'>
        <span className='preview-title'>Live preview</span>
        <span className='preview-summary'>{`${areaLabel} / ${safeSpread}% / ${fillLabel}`}</span>
      </div>
      <div className='viewport' data-full-page={isFullPage ? 'true' : undefined}>
        {isFullPage ? glowElement : undefined}
        <div className='mini-header'>
          <span className='mini-pill short' />
          <span className='mini-pill search' />
        </div>
        <div className='mini-body'>
          <div className='mini-sidebar'>
            <span className='mini-rail-bar' />
            <span className='mini-rail-bar' />
            <span className='mini-rail-bar' />
          </div>
          <div className='mini-content'>
            <div className='mini-stage-wrap'>
              <div className='mini-player-box'>
                {isFullPage ? undefined : glowElement}
                <div className='mini-frame'>
                  <div
                    className='mini-bars'
                    data-ambient-preview-bars='true'
                    style={{
                      opacity: AMBIENT_BAR_OPACITY,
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
                  <div className='mini-scrubber' />
                </div>
              </div>
              <div className='mini-meta'>
                <span className='mini-line title' />
                <div className='mini-actions'>
                  <span className='mini-action primary' />
                  <span className='mini-action' />
                  <span className='mini-action' />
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
    </div>
  )
}
