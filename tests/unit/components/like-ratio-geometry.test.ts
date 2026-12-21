import { describe, expect, it } from 'vite-plus/test'

import { buildLikeRatioPaths, likeRatioSegments } from '../../../src/components/like-ratio-geometry'

describe('like ratio outline geometry', () => {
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
