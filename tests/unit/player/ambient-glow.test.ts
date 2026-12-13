import { describe, expect, it, vi } from 'vite-plus/test'

vi.mock('@emotion/react', () => ({ css: () => '' }))
vi.mock('@emotion/react/jsx-runtime', () => ({ jsx: () => null, jsxs: () => null }))
vi.mock('@emotion/react/jsx-dev-runtime', () => ({ jsxDEV: () => null }))

import type { AmbientDrawContext } from '@banou/media-player/ambient'

import {
  AMBIENT_BAKED_BLUR_PX,
  AMBIENT_BARS_FILTER_DEFAULT,
  AMBIENT_CROP_CONFIRM_READBACKS,
  AMBIENT_CROP_RELAX_READBACKS,
  AMBIENT_FULL_PAGE_BLEND_TAU_MS,
  AMBIENT_FULL_PAGE_MIN_BLEND_ALPHA,
  AMBIENT_GLOW_GRID_HEIGHT,
  AMBIENT_GLOW_GRID_WIDTH,
  AMBIENT_INTERVAL_MS,
  AMBIENT_PAINT_INTERVAL_MS,
  AMBIENT_SNAP_DT_MS,
  ambientBarOpacity,
  ambientOpacity,
  computeAmbientBakedCanvas,
  computeAmbientBlendAlpha,
  computeAverageFrameColor,
  computeContainedVideoRect,
  detectSymmetricBarCrop,
  downsampleForGlow,
  drawAmbientFrame,
  drawEdgeMatchedFrame,
  hasAmbientFrameSignal,
  nextStabilizedAmbientCrop,
  shouldUseImageBitmapSampling,
} from '@banou/media-player/ambient'
import { isWatchAmbientScrolledPastHalf } from '../../../src/player/ambient-glow'
import {
  AMBIENT_AREA_DEFAULT,
  AMBIENT_FILL_MODE_DEFAULT,
  AMBIENT_SPREAD_DEFAULT,
  AMBIENT_SPREAD_MAX,
  AMBIENT_SPREAD_MIN,
  coerceAmbientArea,
  coerceAmbientFillMode,
  coerceAmbientSpread,
  computeAmbientGlowVars,
  formatAmbientFilter,
  resolveWatchAmbientSurface,
} from '../../../src/player/ambient-options'

const makePixels = (width: number, height: number, colorAt: (x: number, y: number) => [number, number, number]) => {
  const out = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4
      const [r, g, b] = colorAt(x, y)
      out[i] = r
      out[i + 1] = g
      out[i + 2] = b
      out[i + 3] = 255
    }
  }
  return out
}

describe('ambientOpacity', () => {
  it('returns zero when ambient mode is disabled, fullscreen, docked, or reduced motion is preferred', () => {
    expect(ambientOpacity({ enabled: false, fullscreen: false, docked: false, reducedMotion: false })).toBe(0)
    expect(ambientOpacity({ enabled: true, fullscreen: true, docked: false, reducedMotion: false })).toBe(0)
    expect(ambientOpacity({ enabled: true, fullscreen: false, docked: true, reducedMotion: false })).toBe(0)
    expect(ambientOpacity({ enabled: true, fullscreen: false, docked: false, reducedMotion: true })).toBe(0)
  })

  it('returns positive opacity when active on the watch stage', () => {
    expect(ambientOpacity({ enabled: true, fullscreen: false, docked: false, reducedMotion: false })).toBeGreaterThan(0)
  })
})

describe('ambientBarOpacity', () => {
  it('returns zero until a frame is ready or when disabled, blocked, fullscreen, docked, full-page, or reduced motion', () => {
    const active = { enabled: true, fullscreen: false, docked: false, reducedMotion: false, hasFrame: true, blocked: false }
    expect(ambientBarOpacity(active)).toBeGreaterThan(0)
    expect(ambientBarOpacity({ ...active, fullPage: false })).toBeGreaterThan(0)
    expect(ambientBarOpacity({ ...active, fullPage: true })).toBe(0)
    expect(ambientBarOpacity({ ...active, hasFrame: false })).toBe(0)
    expect(ambientBarOpacity({ ...active, blocked: true })).toBe(0)
    expect(ambientBarOpacity({ ...active, enabled: false })).toBe(0)
    expect(ambientBarOpacity({ ...active, fullscreen: true })).toBe(0)
    expect(ambientBarOpacity({ ...active, docked: true })).toBe(0)
    expect(ambientBarOpacity({ ...active, reducedMotion: true })).toBe(0)
    expect(ambientBarOpacity({ ...active, fullscreen: true, allowFullscreen: true })).toBeGreaterThan(0)
    expect(ambientBarOpacity({ ...active, fullscreen: true, allowFullscreen: true, enabled: false })).toBe(0)
    expect(ambientBarOpacity({ ...active, fullscreen: true, allowFullscreen: true, hasFrame: false })).toBe(0)
    expect(ambientBarOpacity({ ...active, fullscreen: true, allowFullscreen: true, blocked: true })).toBe(0)
    expect(ambientBarOpacity({ ...active, fullscreen: true, allowFullscreen: true, reducedMotion: true })).toBe(0)
    expect(ambientBarOpacity({ ...active, fullscreen: true, allowFullscreen: true, docked: true })).toBe(0)
    expect(ambientBarOpacity({ ...active, fullscreen: true, allowFullscreen: true, fullPage: true })).toBe(0)
  })

  it('suppresses AmbientBars and enables seamless backdrop only in active non-docked Watch full-page mode', () => {
    const base = {
      ambientMode: true,
      ambientArea: 'full-page' as const,
      docked: false,
      inDocumentPip: false,
      fullscreen: false,
      reducedMotion: false,
      hasFrame: true,
      blocked: false,
    }
    expect(resolveWatchAmbientSurface(base)).toEqual({ fullPageBackdrop: true, seamlessSurface: true })
    expect(resolveWatchAmbientSurface({ ...base, hasFrame: false })).toEqual({ fullPageBackdrop: true, seamlessSurface: false })
    expect(resolveWatchAmbientSurface({ ...base, blocked: true })).toEqual({ fullPageBackdrop: true, seamlessSurface: false })
    expect(resolveWatchAmbientSurface({ ...base, reducedMotion: true })).toEqual({ fullPageBackdrop: false, seamlessSurface: false })
    expect(resolveWatchAmbientSurface({ ...base, ambientArea: 'around' })).toEqual({ fullPageBackdrop: false, seamlessSurface: false })
    expect(resolveWatchAmbientSurface({ ...base, ambientMode: false })).toEqual({ fullPageBackdrop: false, seamlessSurface: false })
    expect(resolveWatchAmbientSurface({ ...base, fullscreen: true })).toEqual({ fullPageBackdrop: false, seamlessSurface: false })
    expect(resolveWatchAmbientSurface({ ...base, docked: true })).toEqual({ fullPageBackdrop: false, seamlessSurface: false })
    expect(resolveWatchAmbientSurface({ ...base, inDocumentPip: true })).toEqual({ fullPageBackdrop: false, seamlessSurface: false })
    expect(resolveWatchAmbientSurface({ ...base, scrollSuppressed: true })).toEqual({ fullPageBackdrop: true, seamlessSurface: false })
  })

  it('detects when the Watch player has scrolled past half its height below the header', () => {
    // Header 56px, player 600px tall -> half is 300px scrolled past headerBottom (playerTop <= -244).
    expect(isWatchAmbientScrolledPastHalf({ playerTop: 68, playerHeight: 600, headerBottom: 56 })).toBe(false)
    expect(isWatchAmbientScrolledPastHalf({ playerTop: -243, playerHeight: 600, headerBottom: 56 })).toBe(false)
    expect(isWatchAmbientScrolledPastHalf({ playerTop: -244, playerHeight: 600, headerBottom: 56 })).toBe(true)
    expect(isWatchAmbientScrolledPastHalf({ playerTop: -400, playerHeight: 600, headerBottom: 56 })).toBe(true)
    expect(isWatchAmbientScrolledPastHalf({ playerTop: -100, playerHeight: 0, headerBottom: 56 })).toBe(false)
    expect(isWatchAmbientScrolledPastHalf({ playerTop: Number.NaN, playerHeight: 600, headerBottom: 56 })).toBe(false)
  })
})

describe('detectSymmetricBarCrop', () => {
  it('crops symmetric encoded pillarbox bars without losing inner picture colors', () => {
    const pixels = makePixels(32, 18, (x) => (x < 4 || x >= 28 ? [2, 2, 2] : [140, 120, 180]))
    expect(detectSymmetricBarCrop(pixels, 32, 18)).toEqual({ x: 4, y: 0, w: 24, h: 18 })
  })

  it('crops symmetric encoded letterbox bars up to 20 percent', () => {
    const pixels = makePixels(32, 18, (_x, y) => (y < 2 || y >= 16 ? [0, 0, 0] : [200, 90, 40]))
    expect(detectSymmetricBarCrop(pixels, 32, 18)).toEqual({ x: 0, y: 2, w: 32, h: 14 })
  })

  it('preserves asymmetric dark scenes and all-black fade frames', () => {
    const leftOnly = makePixels(32, 18, (x) => (x < 5 ? [0, 0, 0] : [110, 150, 210]))
    expect(detectSymmetricBarCrop(leftOnly, 32, 18)).toEqual({ x: 0, y: 0, w: 32, h: 18 })

    const allBlack = makePixels(32, 18, () => [0, 0, 0])
    expect(detectSymmetricBarCrop(allBlack, 32, 18)).toEqual({ x: 0, y: 0, w: 32, h: 18 })
    expect(hasAmbientFrameSignal(allBlack, 32, 18)).toBe(false)
    expect(hasAmbientFrameSignal(leftOnly, 32, 18)).toBe(true)
  })

  it('stabilizes bar crop transitions across noisy dark borders and all-black fade frames (APP-1306)', () => {
    const fullCrop = { x: 0, y: 0, w: 32, h: 18 }
    const tightCrop = { x: 0, y: 2, w: 32, h: 14 }

    // Initial frame or seek locks immediately.
    const seeded = nextStabilizedAmbientCrop({ crop: fullCrop, streak: 0 }, tightCrop, { instant: true, hasSignal: true })
    expect(seeded.crop).toEqual(tightCrop)

    // Alternating border crossings never flip the stabilized crop.
    let alternating = { crop: fullCrop, streak: 0 }
    for (let i = 0; i < 10; i += 1) {
      alternating = nextStabilizedAmbientCrop(alternating, i % 2 === 0 ? tightCrop : fullCrop, { hasSignal: true })
      expect(alternating.crop).toEqual(fullCrop)
    }

    // Tightening requires AMBIENT_CROP_CONFIRM_READBACKS consecutive matching readbacks.
    let state = { crop: fullCrop, streak: 0 }
    for (let i = 1; i < AMBIENT_CROP_CONFIRM_READBACKS; i += 1) {
      state = nextStabilizedAmbientCrop(state, tightCrop, { hasSignal: true })
      expect(state.crop).toEqual(fullCrop)
    }
    state = nextStabilizedAmbientCrop(state, tightCrop, { hasSignal: true })
    expect(state.crop).toEqual(tightCrop)

    // All-black fade frames preserve the active bar crop instead of snapping edge strips outward.
    state = nextStabilizedAmbientCrop(state, fullCrop, { hasSignal: false })
    expect(state.crop).toEqual(tightCrop)

    // Relaxing back out requires AMBIENT_CROP_RELAX_READBACKS matching signal readbacks.
    for (let i = 1; i < AMBIENT_CROP_RELAX_READBACKS; i += 1) {
      state = nextStabilizedAmbientCrop(state, fullCrop, { hasSignal: true })
      expect(state.crop).toEqual(tightCrop)
    }
    state = nextStabilizedAmbientCrop(state, fullCrop, { hasSignal: true })
    expect(state.crop).toEqual(fullCrop)
  })
})

describe('computeContainedVideoRect', () => {
  it('computes exact object-fit: contain bounds across pillarbox, letterbox, matching, and portrait aspect ratios', () => {
    expect(computeContainedVideoRect(1200, 450, 1920, 1080)).toEqual({ x: 200, y: 0, width: 800, height: 450 })
    expect(computeContainedVideoRect(640, 450, 640, 240)).toEqual({ x: 0, y: 105, width: 640, height: 240 })
    expect(computeContainedVideoRect(1280, 720, 1920, 1080)).toEqual({ x: 0, y: 0, width: 1280, height: 720 })
    expect(computeContainedVideoRect(960, 540, 1080, 1920)).toEqual({ x: 328.125, y: 0, width: 303.75, height: 540 })
  })

  it('handles zero or non-finite dimensions safely without NaN', () => {
    expect(computeContainedVideoRect(800, 450, 0, 0)).toEqual({ x: 0, y: 0, width: 800, height: 450 })
    expect(computeContainedVideoRect(800, 450, Number.NaN, 1080)).toEqual({ x: 0, y: 0, width: 800, height: 450 })
    expect(computeContainedVideoRect(0, 450, 1920, 1080)).toEqual({ x: 0, y: 0, width: 0, height: 450 })
  })
})

describe('drawEdgeMatchedFrame', () => {
  const createRecorder = () => {
    const drawCalls: { sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number, tx: number, ty: number, scaleX: number, scaleY: number }[] = []
    const clearCalls: [number, number, number, number][] = []
    let tx = 0
    let ty = 0
    let scaleX = 1
    let scaleY = 1
    const stack: [number, number, number, number][] = []
    const ctx = {
      clearRect: (x: number, y: number, w: number, h: number) => clearCalls.push([x, y, w, h]),
      save: () => stack.push([tx, ty, scaleX, scaleY]),
      restore: () => {
        const prev = stack.pop()
        if (prev) [tx, ty, scaleX, scaleY] = prev
      },
      translate: (x: number, y: number) => {
        tx += x * scaleX
        ty += y * scaleY
      },
      scale: (x: number, y: number) => {
        scaleX *= x
        scaleY *= y
      },
      drawImage: (_img: unknown, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number) => {
        drawCalls.push({ sx, sy, sw, sh, dx, dy, dw, dh, tx, ty, scaleX, scaleY })
      },
    }
    return { ctx, drawCalls, clearCalls }
  }

  it('draws the frame inside videoRect and mirrors outer ~8% strips into surrounding margins and corners', () => {
    const { ctx, drawCalls, clearCalls } = createRecorder()
    drawEdgeMatchedFrame(
      ctx,
      {} as CanvasImageSource,
      64,
      36,
      64,
      36,
      { x: 10, y: 4, width: 44, height: 28 },
    )

    expect(clearCalls).toEqual([[0, 0, 64, 36]])
    expect(drawCalls).toHaveLength(9)
    expect(drawCalls[0]).toMatchObject({ sx: 0, sy: 0, sw: 64, sh: 36, dx: 10, dy: 4, dw: 44, dh: 28, scaleX: 1, scaleY: 1 })

    // Left strip samples sx=0..5 (outer ~8%, never center) and mirrors flush against x=10
    expect(drawCalls[1]).toMatchObject({ sx: 0, sy: 0, sw: 5, sh: 36, dx: 0, dy: 4, dw: 10, dh: 28, tx: 10, scaleX: -1, scaleY: 1 })
    // Right strip samples sx=59..64 and mirrors flush against x=54
    expect(drawCalls[2]).toMatchObject({ sx: 59, sy: 0, sw: 5, sh: 36, dx: 0, dy: 4, dw: 10, dh: 28, tx: 64, scaleX: -1, scaleY: 1 })
    // Top strip samples sy=0..3 and mirrors flush against y=4
    expect(drawCalls[3]).toMatchObject({ sx: 0, sy: 0, sw: 64, sh: 3, dx: 10, dy: 0, dw: 44, dh: 4, ty: 4, scaleX: 1, scaleY: -1 })
    // Bottom strip samples sy=33..36 and mirrors flush against y=32
    expect(drawCalls[4]).toMatchObject({ sx: 0, sy: 33, sw: 64, sh: 3, dx: 10, dy: 0, dw: 44, dh: 4, ty: 36, scaleX: 1, scaleY: -1 })
    // Corners sample outer 5x3 corner strips under dual mirroring
    expect(drawCalls[5]).toMatchObject({ sx: 0, sy: 0, sw: 5, sh: 3, tx: 10, ty: 4, scaleX: -1, scaleY: -1 })
    expect(drawCalls[6]).toMatchObject({ sx: 59, sy: 0, sw: 5, sh: 3, tx: 64, ty: 4, scaleX: -1, scaleY: -1 })
    expect(drawCalls[7]).toMatchObject({ sx: 0, sy: 33, sw: 5, sh: 3, tx: 10, ty: 36, scaleX: -1, scaleY: -1 })
    expect(drawCalls[8]).toMatchObject({ sx: 59, sy: 33, sw: 5, sh: 3, tx: 64, ty: 36, scaleX: -1, scaleY: -1 })
  })
})

describe('ambient customization options', () => {
  it('coerces invalid area, spread, and fillMode values safely', () => {
    expect(coerceAmbientArea('sides')).toBe('sides')
    expect(coerceAmbientArea('full-page')).toBe('full-page')
    expect(coerceAmbientArea('bogus')).toBe(AMBIENT_AREA_DEFAULT)

    expect(coerceAmbientSpread(150)).toBe(150)
    expect(coerceAmbientSpread(5)).toBe(AMBIENT_SPREAD_MIN)
    expect(coerceAmbientSpread(999)).toBe(AMBIENT_SPREAD_MAX)
    expect(coerceAmbientSpread(Number.NaN)).toBe(AMBIENT_SPREAD_DEFAULT)

    expect(coerceAmbientFillMode('vivid')).toBe('vivid')
    expect(coerceAmbientFillMode('average')).toBe('average')
    expect(coerceAmbientFillMode(42)).toBe(AMBIENT_FILL_MODE_DEFAULT)
  })

  it('computes placement-aware spread offsets, full-page fixed layout, and vivid boosts', () => {
    const watchAround = computeAmbientGlowVars('around', 100, 'edge', 'watch')
    const shortsAround = computeAmbientGlowVars('around', 100, 'edge', 'shorts')
    expect(watchAround.position).toBe('absolute')
    expect(shortsAround.position).toBe('absolute')
    // Shorts side spread at 100% (-14rem) is wider than Watch (-6.4rem) so Shorts ambient glow isn't shy.
    expect(Math.abs(Number.parseFloat(shortsAround.left))).toBeGreaterThan(Math.abs(Number.parseFloat(watchAround.left)))

    const sides = computeAmbientGlowVars('sides', 150, 'edge', 'watch')
    expect(sides.top).toBe('0px')
    expect(sides.bottom).toBe('0px')
    expect(sides.left).toBe('-14.40rem')

    const topBottom = computeAmbientGlowVars('top-bottom', 100, 'edge', 'watch')
    expect(topBottom.left).toBe('0px')
    expect(topBottom.right).toBe('0px')
    expect(topBottom.top).toBe('-6.40rem')

    const fullPage = computeAmbientGlowVars('full-page', 120, 'vivid', 'shorts')
    expect(fullPage.position).toBe('fixed')
    expect(fullPage.top).toBe('0px')
    expect(fullPage.right).toBe('0px')
    expect(fullPage.bottom).toBe('0px')
    expect(fullPage.left).toBe('0px')
    expect(fullPage.mask).toBe('none')
    expect(fullPage.filter).toContain('saturate(2.2)')
    expect(fullPage.opacityScale).toBeGreaterThan(1)
    expect(watchAround.bleed).toBe('22.80rem')
    expect(topBottom.bleed).toBe('22.80rem')
    expect(topBottom.mask).toContain('linear-gradient(90deg')
    expect(sides.bleed).toBe('26.79rem')
    expect(computeAmbientGlowVars('full-page', 100, 'edge', 'watch').bleed).toBe('27.36rem')
    expect(computeAmbientGlowVars('full-page', 200, 'edge', 'watch').bleed).toBe('36.94rem')
  })

  it('computes cropped average color and dispatches fill modes in drawAmbientFrame', () => {
    const pixels = makePixels(4, 4, (x) => (x === 0 || x === 3 ? [0, 0, 0] : [120, 60, 180]))
    expect(computeAverageFrameColor(pixels, 4, 4, { x: 1, y: 0, w: 2, h: 4 })).toBe('rgb(120, 60, 180)')
    expect(computeAverageFrameColor(pixels, 0, 4)).toBeUndefined()

    const drawCalls: { sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number }[] = []
    const clearCalls: [number, number, number, number][] = []
    const fillRectCalls: [number, number, number, number][] = []
    const ctx: AmbientDrawContext = {
      clearRect: (x, y, width, height) => { clearCalls.push([x, y, width, height]) },
      drawImage: (_img, sx, sy, sw, sh, dx, dy, dw, dh) => { drawCalls.push({ sx, sy, sw, sh, dx, dy, dw, dh }) },
      save: () => {},
      restore: () => {},
      translate: () => {},
      scale: () => {},
      fillStyle: '',
      fillRect: (x: number, y: number, width: number, height: number) => {
        fillRectCalls.push([x, y, width, height])
      },
    }

    drawAmbientFrame(ctx, {} as CanvasImageSource, 64, 36, 64, 36, { x: 10, y: 0, width: 44, height: 36 }, { x: 4, y: 2, w: 56, h: 32 }, 'average', 'rgb(10, 20, 30)')
    expect(ctx.fillStyle).toBe('rgb(10, 20, 30)')
    expect(fillRectCalls).toEqual([[0, 0, 64, 36]])
    expect(drawCalls).toHaveLength(0)

    drawAmbientFrame(ctx, {} as CanvasImageSource, 64, 36, 64, 36, { x: 10, y: 0, width: 44, height: 36 }, { x: 4, y: 2, w: 56, h: 32 }, 'stretch', undefined)
    expect(clearCalls).toHaveLength(2)
    expect(drawCalls).toEqual([expect.objectContaining({ sx: 4, sy: 2, sw: 56, sh: 32, dx: 0, dy: 0, dw: 64, dh: 36 })])
  })

  it('downscales and smooths high-frequency stripes while preserving broad regional colors and stronger blur', () => {
    const blurOf = (filter: string) => Number(/blur\((\d+(?:\.\d+)?)rem\)/.exec(filter)?.[1] ?? 0)
    expect(blurOf(computeAmbientGlowVars('around', 100, 'edge', 'watch').filter)).toBeGreaterThanOrEqual(7.4)
    expect(blurOf(computeAmbientGlowVars('full-page', 150, 'edge', 'watch').filter)).toBeGreaterThanOrEqual(9.5)

    // 8 sharp alternating vertical stripes at sample width 32 collapse cleanly into a soft gradient.
    const stripes = makePixels(32, 18, x => ((Math.floor((x * 8) / 32) % 2) === 0 ? [255, 0, 64] : [0, 229, 255]))
    const grid = downsampleForGlow(stripes, 32, 18)
    expect(grid.length).toBe(AMBIENT_GLOW_GRID_WIDTH * AMBIENT_GLOW_GRID_HEIGHT * 4)

    let minR = 255
    let maxR = 0
    const rowMid = Math.floor(AMBIENT_GLOW_GRID_HEIGHT / 2)
    for (let x = 0; x < AMBIENT_GLOW_GRID_WIDTH; x += 1) {
      const r = grid[(rowMid * AMBIENT_GLOW_GRID_WIDTH + x) * 4]!
      if (r < minR) minR = r
      if (r > maxR) maxR = r
    }
    expect(maxR - minR).toBeLessThan(95)

    // Broad two-half split retains strong regional color separation.
    const split = makePixels(32, 18, x => (x < 16 ? [255, 0, 64] : [0, 64, 255]))
    const splitGrid = downsampleForGlow(split, 32, 18)
    const leftIdx = (rowMid * AMBIENT_GLOW_GRID_WIDTH + 1) * 4
    const rightIdx = (rowMid * AMBIENT_GLOW_GRID_WIDTH + AMBIENT_GLOW_GRID_WIDTH - 2) * 4
    expect(splitGrid[leftIdx]! - splitGrid[rightIdx]!).toBeGreaterThan(200)
    expect(splitGrid[rightIdx + 2]! - splitGrid[leftIdx + 2]!).toBeGreaterThan(150)
  })

  it('reads the video about 10 times a second and eases a scene cut within 200 ms without visible steps (APP-1212)', () => {
    // At most about 10.5 readbacks a second, the loop allowing 5 ms of frame timing jitter.
    expect(1000 / (AMBIENT_INTERVAL_MS - 5)).toBeLessThanOrEqual(10.6)
    expect(computeAmbientBlendAlpha(16, true)).toBe(1)

    // A baked glow repaints at most every AMBIENT_PAINT_INTERVAL_MS between samples: frames of 24, 30 and 60 fps
    // video. The first paint after a cut eases from one paint interval, as the sampler does after a settled glow.
    for (const frameMs of [1000 / 24, 1000 / 30, 1000 / 60]) {
      const paintMs = Math.ceil(AMBIENT_PAINT_INTERVAL_MS / frameMs) * frameMs
      let shown = 0
      let largestStep = 0
      let sinceSample = 0
      let dt = AMBIENT_PAINT_INTERVAL_MS
      while (shown < 0.9 && sinceSample < 1000) {
        const next = shown + (1 - shown) * computeAmbientBlendAlpha(dt)
        largestStep = Math.max(largestStep, next - shown)
        shown = next
        if (shown < 0.9) sinceSample += paintMs
        dt = paintMs
      }
      // The sample comes at most one interval after the cut, so 90% of the change shows within about 200 ms of it,
      // and no single paint jumps more than half of it.
      expect(AMBIENT_INTERVAL_MS + sinceSample).toBeLessThanOrEqual(210)
      expect(largestStep).toBeLessThanOrEqual(0.5)
    }

    // A CSS blurred glow paints only at samples: the first one covers most of a cut and the second all but a trace.
    const atSample = computeAmbientBlendAlpha(AMBIENT_INTERVAL_MS)
    expect(atSample).toBeGreaterThanOrEqual(0.8)
    expect(atSample).toBeLessThan(1)
    expect(1 - (1 - atSample) ** 2).toBeGreaterThanOrEqual(0.98)

    // Full-page ambient uses slower liquid easing and never snaps on non-instant dtMs spikes.
    expect(
      computeAmbientBlendAlpha(AMBIENT_SNAP_DT_MS, false, AMBIENT_FULL_PAGE_BLEND_TAU_MS, AMBIENT_FULL_PAGE_MIN_BLEND_ALPHA),
    ).toBeLessThan(1)
    expect(
      computeAmbientBlendAlpha(1000, false, AMBIENT_FULL_PAGE_BLEND_TAU_MS, AMBIENT_FULL_PAGE_MIN_BLEND_ALPHA),
    ).toBeLessThan(1)

    let fullPageShown = 0
    let fullPageLargestStep = 0
    let elapsedMs = 0
    while (elapsedMs < 350) {
      const alpha = computeAmbientBlendAlpha(
        AMBIENT_PAINT_INTERVAL_MS,
        false,
        AMBIENT_FULL_PAGE_BLEND_TAU_MS,
        AMBIENT_FULL_PAGE_MIN_BLEND_ALPHA,
      )
      const next = fullPageShown + (1 - fullPageShown) * alpha
      fullPageLargestStep = Math.max(fullPageLargestStep, next - fullPageShown)
      fullPageShown = next
      elapsedMs += AMBIENT_PAINT_INTERVAL_MS
    }
    expect(fullPageLargestStep).toBeLessThanOrEqual(0.25)
    expect(fullPageShown).toBeGreaterThan(0.85)
  })

  it('bakes the glow filter into a canvas a few blur radii across that matches the CSS filter it replaces (APP-1212)', () => {
    const blurPxOf = (filter: string) => Number(/blur\((\d+(?:\.\d+)?)px\)/.exec(filter)?.[1] ?? 0)
    const around = computeAmbientGlowVars('around', 100, 'edge', 'watch')
    expect(around.filter).toBe('blur(7.60rem) saturate(1.65) brightness(1.08)')
    expect(formatAmbientFilter(around.filterSpec)).toBe(around.filter)

    // Watch 'around' glow box of a 1280x720 player: 1408x880 CSS px, blur 7.6rem at 10 px per rem.
    const baked = computeAmbientBakedCanvas(1408, 880, around.filterSpec, 10)
    expect(baked.width).toBeLessThan(1408 / 10)
    expect(baked.height).toBeLessThan(880 / 10)
    expect(blurPxOf(baked.filter)).toBeGreaterThanOrEqual(AMBIENT_BAKED_BLUR_PX * 0.9)
    expect(blurPxOf(baked.filter)).toBeLessThanOrEqual(AMBIENT_BAKED_BLUR_PX * 1.1)
    // Stretched back to its CSS box, the baked blur is the CSS blur within 2%, in both directions.
    expect(Math.abs(blurPxOf(baked.filter) * 1408 / baked.width - 76)).toBeLessThanOrEqual(76 * 0.02)
    expect(Math.abs(blurPxOf(baked.filter) * 880 / baked.height - 76)).toBeLessThanOrEqual(76 * 0.02)
    expect(baked.filter).toContain('saturate(1.65) brightness(1.08)')

    for (const [area, spread, fill] of [['full-page', 200, 'vivid'], ['sides', 25, 'average'], ['top-bottom', 150, 'stretch']] as const) {
      const vars = computeAmbientGlowVars(area, spread, fill, 'watch')
      const css = vars.filterSpec.blurUnits * 10
      const box = computeAmbientBakedCanvas(2468, 1628, vars.filterSpec, 10)
      expect(Math.abs(blurPxOf(box.filter) * 2468 / box.width - css)).toBeLessThanOrEqual(css * 0.02)
      expect(box.filter).toContain(`saturate(${vars.filterSpec.saturate}) brightness(${vars.filterSpec.brightness})`)
    }

    const bars = computeAmbientBakedCanvas(1360, 800, AMBIENT_BARS_FILTER_DEFAULT, 10)
    expect(Math.abs(blurPxOf(bars.filter) * 1360 / bars.width - 38)).toBeLessThanOrEqual(38 * 0.02)
    expect(bars.filter).toContain('saturate(1.55) brightness(0.92)')

    expect(computeAmbientBakedCanvas(0, Number.NaN, around.filterSpec, 10)).toMatchObject({ width: 1, height: 1 })
  })

  it('draws a single seam pass when seamlessPasses is 1 for baked canvases vs 4 passes by default', () => {
    const createSpyCtx = () => {
      let drawCalls = 0
      const ctx: AmbientDrawContext = {
        clearRect: () => {},
        drawImage: () => { drawCalls += 1 },
        save: () => {},
        restore: () => {},
        translate: () => {},
        scale: () => {},
      }
      return { ctx, draws: () => drawCalls }
    }

    const baked = createSpyCtx()
    drawAmbientFrame(baked.ctx, {} as CanvasImageSource, 64, 36, 64, 36, { x: 10, y: 0, width: 44, height: 36 }, undefined, 'edge', undefined, true, 1)
    expect(baked.draws()).toBe(3)

    const css = createSpyCtx()
    drawAmbientFrame(css.ctx, {} as CanvasImageSource, 64, 36, 64, 36, { x: 10, y: 0, width: 44, height: 36 }, undefined, 'edge', undefined, true)
    expect(css.draws()).toBe(12)

    const bakedInset = createSpyCtx()
    drawAmbientFrame(bakedInset.ctx, {} as CanvasImageSource, 64, 36, 64, 36, { x: 10, y: 6, width: 44, height: 24 }, undefined, 'edge', undefined, true, 1)
    const cssInset = createSpyCtx()
    drawAmbientFrame(cssInset.ctx, {} as CanvasImageSource, 64, 36, 64, 36, { x: 10, y: 6, width: 44, height: 24 }, undefined, 'edge', undefined, true)
    expect(bakedInset.draws()).toBe(9)
    expect(cssInset.draws()).toBe(36)
  })

  it('disables createImageBitmap sampling on WebKit/Safari while keeping it enabled on Chromium and Firefox', () => {
    const prev = (globalThis as { createImageBitmap?: unknown }).createImageBitmap
    ;(globalThis as { createImageBitmap?: unknown }).createImageBitmap = async () => ({ close() {} })
    try {
      expect(shouldUseImageBitmapSampling('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.2 Safari/605.1.15')).toBe(false)
      expect(shouldUseImageBitmapSampling('Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1')).toBe(false)
      expect(shouldUseImageBitmapSampling('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)')).toBe(false)
      expect(shouldUseImageBitmapSampling('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36')).toBe(true)
      expect(shouldUseImageBitmapSampling('Mozilla/5.0 (X11; Linux x86_64; rv:136.0) Gecko/20100101 Firefox/136.0')).toBe(true)
    } finally {
      ;(globalThis as { createImageBitmap?: unknown }).createImageBitmap = prev
    }
  })
})
