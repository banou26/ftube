import { describe, expect, it } from 'vite-plus/test'

import {
  buildLikeRatioPaths,
  LIKE_RATIO_FADE_STOPS,
  LIKE_RATIO_STROKE_WIDTH,
  likeRatioSegments,
} from '../../../src/components/like-ratio-geometry'

describe('like ratio outline geometry', () => {
  it('defines refined stroke width and monotonic vertical fade stops from side midpoint to bottom', () => {
    expect(LIKE_RATIO_STROKE_WIDTH).toBe(2)
    expect(LIKE_RATIO_FADE_STOPS.length).toBeGreaterThanOrEqual(4)
    expect(LIKE_RATIO_FADE_STOPS[0]).toEqual({ offset: '0%', opacity: 0 })
    expect(LIKE_RATIO_FADE_STOPS[LIKE_RATIO_FADE_STOPS.length - 1]).toEqual({ offset: '100%', opacity: 1 })

    let prevOffset = -1
    let prevOpacity = -1
    for (const stop of LIKE_RATIO_FADE_STOPS) {
      const offset = Number.parseFloat(stop.offset)
      expect(offset).toBeGreaterThan(prevOffset)
      expect(stop.opacity).toBeGreaterThanOrEqual(prevOpacity)
      expect(stop.opacity).toBeGreaterThanOrEqual(0)
      expect(stop.opacity).toBeLessThanOrEqual(1)
      prevOffset = offset
      prevOpacity = stop.opacity
    }

    expect(buildLikeRatioPaths({ width: 168, height: 36, strokeWidth: LIKE_RATIO_STROKE_WIDTH })).toEqual({
      forward: 'M 1 18 A 17 17 0 0 0 18 35 L 150 35 A 17 17 0 0 0 167 18',
      reverse: 'M 167 18 A 17 17 0 0 1 150 35 L 18 35 A 17 17 0 0 1 1 18',
    })
  })

  it('returns undefined when dimensions are non-finite or too small for the stroke', () => {
    expect(buildLikeRatioPaths({ width: 0, height: 36, strokeWidth: 2.5 })).toBeUndefined()
    expect(buildLikeRatioPaths({ width: 100, height: 2.5, strokeWidth: 2.5 })).toBeUndefined()
    expect(buildLikeRatioPaths({ width: Number.NaN, height: 36, strokeWidth: 2.5 })).toBeUndefined()
    expect(buildLikeRatioPaths({ width: 168, height: 36, strokeWidth: 0 })).toBeUndefined()
  })

  it('builds forward and mirrored reverse bottom-half pill outline paths with centered side endpoints', () => {
    const paths = buildLikeRatioPaths({ width: 168, height: 36, strokeWidth: 2.5 })
    expect(paths).toEqual({
      forward: 'M 1.25 18 A 16.75 16.75 0 0 0 18 34.75 L 150 34.75 A 16.75 16.75 0 0 0 166.75 18',
      reverse: 'M 166.75 18 A 16.75 16.75 0 0 1 150 34.75 L 18 34.75 A 16.75 16.75 0 0 1 1.25 18',
    })
  })

  it('omits the straight segment cleanly when pill width is at or below its height', () => {
    const paths = buildLikeRatioPaths({ width: 36, height: 36, strokeWidth: 2.5 })
    expect(paths).toEqual({
      forward: 'M 1.25 18 A 16.75 16.75 0 0 0 18 34.75 A 16.75 16.75 0 0 0 34.75 18',
      reverse: 'M 34.75 18 A 16.75 16.75 0 0 1 18 34.75 A 16.75 16.75 0 0 1 1.25 18',
    })
  })

  it('computes stroke dash segments cleanly across edge and split percentages', () => {
    expect(likeRatioSegments(100)).toEqual({
      likeVisible: true,
      dislikeVisible: false,
      likeDash: undefined,
      dislikeDash: undefined,
    })
    expect(likeRatioSegments(140)).toEqual({
      likeVisible: true,
      dislikeVisible: false,
      likeDash: undefined,
      dislikeDash: undefined,
    })
    expect(likeRatioSegments(0)).toEqual({
      likeVisible: false,
      dislikeVisible: true,
      likeDash: undefined,
      dislikeDash: undefined,
    })
    expect(likeRatioSegments(-10)).toEqual({
      likeVisible: false,
      dislikeVisible: true,
      likeDash: undefined,
      dislikeDash: undefined,
    })
    expect(likeRatioSegments(96.86)).toEqual({
      likeVisible: true,
      dislikeVisible: true,
      likeDash: '96.86 100',
      dislikeDash: '3.14 100',
    })
    expect(likeRatioSegments(50)).toEqual({
      likeVisible: true,
      dislikeVisible: true,
      likeDash: '50 100',
      dislikeDash: '50 100',
    })
  })
})
