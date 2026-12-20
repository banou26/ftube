import { describe, expect, it } from 'vite-plus/test'

import {
  ensureRangeVisible,
  fullTimelineView,
  isTimelineZoomed,
  minTimelineViewSpanMs,
  panTimelineView,
  presetClipRange,
  timeAtViewportRatio,
  timelineDurationPresets,
  timelineRangePercentages,
  timelineZoomLabel,
  wheelZoomFactor,
  zoomTimelineView,
  zoomToClipRange,
} from '../../../src/downloads/clip-timeline'

const THREE_HOURS_MS = 10_800_000

describe('clip timeline math', () => {
  it('computes minimum zoom span cleanly across short and 3-hour videos', () => {
    expect(minTimelineViewSpanMs(0)).toBe(0)
    expect(minTimelineViewSpanMs(1_500)).toBe(1_500)
    expect(minTimelineViewSpanMs(2_000)).toBe(2_000)
    expect(minTimelineViewSpanMs(6_000)).toBe(3_000)
    expect(minTimelineViewSpanMs(120_000)).toBe(10_000)
    expect(minTimelineViewSpanMs(THREE_HOURS_MS)).toBe(10_000)
  })

  it('zooms around the pointer anchor and clamps within duration bounds', () => {
    const full = fullTimelineView(THREE_HOURS_MS)
    expect(full).toEqual({ startMs: 0, endMs: THREE_HOURS_MS })
    expect(isTimelineZoomed(full, THREE_HOURS_MS)).toBe(false)

    // Anchor at 1/3 (1:00:00 = 3,600,000 ms), zoom in 2x
    const zoomed = zoomTimelineView(full, THREE_HOURS_MS, 2, 1 / 3)
    expect(zoomed.endMs - zoomed.startMs).toBe(5_400_000)
    const anchoredTime = zoomed.startMs + (zoomed.endMs - zoomed.startMs) * (1 / 3)
    expect(Math.abs(anchoredTime - 3_600_000)).toBeLessThanOrEqual(1)
    expect(isTimelineZoomed(zoomed, THREE_HOURS_MS)).toBe(true)

    // Zooming past max zoom floors at minTimelineViewSpanMs (10s)
    const maxZoomed = zoomTimelineView(zoomed, THREE_HOURS_MS, 10_000, 0.5)
    expect(maxZoomed.endMs - maxZoomed.startMs).toBe(10_000)
    expect(maxZoomed.startMs).toBeGreaterThanOrEqual(0)
    expect(maxZoomed.endMs).toBeLessThanOrEqual(THREE_HOURS_MS)

    // Zooming near right edge keeps the pointer timestamp stationary inside bounds
    const edgeZoomed = zoomTimelineView(full, THREE_HOURS_MS, 4, 0.99)
    const edgeAnchor = edgeZoomed.startMs + (edgeZoomed.endMs - edgeZoomed.startMs) * 0.99
    expect(Math.abs(edgeAnchor - THREE_HOURS_MS * 0.99)).toBeLessThanOrEqual(1)
    expect(edgeZoomed.endMs).toBeLessThanOrEqual(THREE_HOURS_MS)
    expect(edgeZoomed.endMs - edgeZoomed.startMs).toBe(2_700_000)

    // Zooming out near the right edge clamps cleanly to durationMs
    const rightClamped = zoomTimelineView({ startMs: 8_100_000, endMs: THREE_HOURS_MS }, THREE_HOURS_MS, 0.5, 0.2)
    expect(rightClamped.endMs).toBe(THREE_HOURS_MS)
    expect(rightClamped.endMs - rightClamped.startMs).toBe(5_400_000)

    // Zooming out near the left edge clamps cleanly to 0
    const leftClamped = zoomTimelineView({ startMs: 0, endMs: 2_700_000 }, THREE_HOURS_MS, 0.5, 0.8)
    expect(leftClamped.startMs).toBe(0)
    expect(leftClamped.endMs).toBe(5_400_000)

    // Zooming all the way out returns full timeline
    const zoomedOut = zoomTimelineView(zoomed, THREE_HOURS_MS, 0.01, 0.5)
    expect(zoomedOut).toEqual({ startMs: 0, endMs: THREE_HOURS_MS })
  })

  it('pans while preserving exact viewport span and clamping to bounds', () => {
    const view = { startMs: 3_600_000, endMs: 3_660_000 }
    expect(panTimelineView(view, 30_000, THREE_HOURS_MS)).toEqual({ startMs: 3_630_000, endMs: 3_690_000 })
    expect(panTimelineView(view, -10_000_000, THREE_HOURS_MS)).toEqual({ startMs: 0, endMs: 60_000 })
    expect(panTimelineView(view, 10_000_000, THREE_HOURS_MS)).toEqual({
      startMs: THREE_HOURS_MS - 60_000,
      endMs: THREE_HOURS_MS,
    })
  })

  it('normalizes wheel delta modes and clamps extreme wheel zoom factors', () => {
    expect(wheelZoomFactor(-120, 0)).toBeGreaterThan(1)
    expect(wheelZoomFactor(120, 0)).toBeLessThan(1)
    expect(wheelZoomFactor(0, 0)).toBe(1)

    // deltaMode 1 (lines) scales by 32
    expect(wheelZoomFactor(-3, 1)).toBeCloseTo(wheelZoomFactor(-96, 0), 6)
    // deltaMode 2 (pages) scales by 240
    expect(wheelZoomFactor(-1, 2)).toBeCloseTo(wheelZoomFactor(-240, 0), 6)

    // Extreme deltas are clamped to reasonable bounds
    expect(wheelZoomFactor(-100_000, 0)).toBeLessThanOrEqual(4)
    expect(wheelZoomFactor(100_000, 0)).toBeGreaterThanOrEqual(0.25)
  })

  it('centers clip ranges comfortably when zooming to a clip', () => {
    const centered = zoomToClipRange(THREE_HOURS_MS, { startMs: 5_000_000, endMs: 5_020_000 })
    expect(centered.endMs - centered.startMs).toBe(50_000)
    expect(centered.startMs).toBeLessThanOrEqual(5_000_000)
    expect(centered.endMs).toBeGreaterThanOrEqual(5_020_000)

    // Very short clips on >30s videos get a 30s floor window
    const floorWindow = zoomToClipRange(THREE_HOURS_MS, { startMs: 60_000, endMs: 62_000 })
    expect(floorWindow.endMs - floorWindow.startMs).toBe(30_000)

    // Near start/end clamps cleanly
    const startClip = zoomToClipRange(THREE_HOURS_MS, { startMs: 0, endMs: 10_000 })
    expect(startClip.startMs).toBe(0)
    expect(startClip.endMs).toBe(30_000)

    const endClip = zoomToClipRange(THREE_HOURS_MS, { startMs: THREE_HOURS_MS - 10_000, endMs: THREE_HOURS_MS })
    expect(endClip.endMs).toBe(THREE_HOURS_MS)
    expect(endClip.startMs).toBe(THREE_HOURS_MS - 30_000)

    // Short video <= 30s stays full
    expect(zoomToClipRange(20_000, { startMs: 2_000, endMs: 5_000 })).toEqual({ startMs: 0, endMs: 20_000 })
  })

  it('pans or widens zoomed view to keep an edited range visible', () => {
    const view = { startMs: 3_600_000, endMs: 3_660_000 }
    // Already visible -> unchanged
    expect(ensureRangeVisible(view, THREE_HOURS_MS, { startMs: 3_610_000, endMs: 3_640_000 })).toEqual(view)
    // Moved past right edge -> pan keeping span
    const pannedRight = ensureRangeVisible(view, THREE_HOURS_MS, { startMs: 7_200_000, endMs: 7_220_000 })
    expect(pannedRight.endMs - pannedRight.startMs).toBe(60_000)
    expect(pannedRight.startMs).toBeLessThanOrEqual(7_200_000)
    expect(pannedRight.endMs).toBeGreaterThanOrEqual(7_220_000)
    // Range wider than current view -> zoom out to fit with breathing room
    const widened = ensureRangeVisible(view, THREE_HOURS_MS, { startMs: 3_600_000, endMs: 3_900_000 })
    expect(widened.startMs).toBeLessThanOrEqual(3_600_000)
    expect(widened.endMs).toBeGreaterThanOrEqual(3_900_000)
  })

  it('computes duration presets and preserves start unless hitting duration end', () => {
    expect(timelineDurationPresets(10_000)).toEqual([])
    expect(timelineDurationPresets(20_000).map((p) => p.label)).toEqual(['15 s'])
    expect(timelineDurationPresets(120_000).map((p) => p.label)).toEqual(['15 s', '30 s', '1 min'])
    expect(timelineDurationPresets(THREE_HOURS_MS).map((p) => p.label)).toEqual(['15 s', '30 s', '1 min', '5 min'])

    expect(presetClipRange(120_000, 10_000, 30_000)).toEqual({ startMs: 10_000, endMs: 40_000 })
    expect(presetClipRange(120_000, 105_000, 30_000)).toEqual({ startMs: 90_000, endMs: 120_000 })
    expect(presetClipRange(20_000, 10_000, 30_000)).toEqual({ startMs: 0, endMs: 20_000 })
  })

  it('formats zoom labels cleanly', () => {
    expect(timelineZoomLabel({ startMs: 0, endMs: THREE_HOURS_MS }, THREE_HOURS_MS)).toBe('1x')
    expect(timelineZoomLabel({ startMs: 0, endMs: THREE_HOURS_MS / 2.5 }, THREE_HOURS_MS)).toBe('2.5x')
    expect(timelineZoomLabel({ startMs: 0, endMs: 10_000 }, 120_000)).toBe('12x')
    expect(timelineZoomLabel({ startMs: 0, endMs: 10_000 }, THREE_HOURS_MS)).toBe('1080x')
  })

  it('computes safe range overlay percentages for inside, partial, and off-screen selections', () => {
    const view = { startMs: 3_600_000, endMs: 3_660_000 }
    expect(timelineRangePercentages(view, { startMs: 3_615_000, endMs: 3_645_000 })).toEqual({
      visible: true,
      startPct: 25,
      endPct: 75,
      leftVisible: true,
      rightVisible: true,
    })

    // Left off-screen, right inside
    expect(timelineRangePercentages(view, { startMs: 3_500_000, endMs: 3_630_000 })).toEqual({
      visible: true,
      startPct: 0,
      endPct: 50,
      leftVisible: false,
      rightVisible: true,
    })

    // Both off-screen spanning entire view
    expect(timelineRangePercentages(view, { startMs: 0, endMs: THREE_HOURS_MS })).toEqual({
      visible: true,
      startPct: 0,
      endPct: 100,
      leftVisible: false,
      rightVisible: false,
    })

    // Completely left of viewport
    expect(timelineRangePercentages(view, { startMs: 0, endMs: 1_000_000 })).toEqual({
      visible: false,
      startPct: 0,
      endPct: 0,
      leftVisible: false,
      rightVisible: false,
    })

    // Completely right of viewport
    expect(timelineRangePercentages(view, { startMs: 4_000_000, endMs: 5_000_000 })).toEqual({
      visible: false,
      startPct: 100,
      endPct: 100,
      leftVisible: false,
      rightVisible: false,
    })
  })

  it('maps viewport ratios to whole-second ms clamped inside duration', () => {
    const view = { startMs: 3_600_000, endMs: 3_660_000 }
    expect(timeAtViewportRatio(view, -0.5, THREE_HOURS_MS)).toBe(3_600_000)
    expect(timeAtViewportRatio(view, 0, THREE_HOURS_MS)).toBe(3_600_000)
    expect(timeAtViewportRatio(view, 0.25, THREE_HOURS_MS)).toBe(3_615_000)
    expect(timeAtViewportRatio(view, 0.504, THREE_HOURS_MS)).toBe(3_630_000)
    expect(timeAtViewportRatio(view, 1, THREE_HOURS_MS)).toBe(3_660_000)
    expect(timeAtViewportRatio(view, 1.5, THREE_HOURS_MS)).toBe(3_660_000)
    expect(timeAtViewportRatio({ startMs: 0, endMs: 19_400 }, 1, 19_400)).toBe(19_400)
  })
})
