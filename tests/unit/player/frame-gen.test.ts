import { describe, expect, it } from 'vite-plus/test'

import { FRAME_GEN_MAX_PIXELS, fpsFromMediaTimes, frameGenSize, needsFrameGen } from '../../../src/player/frame-gen'

describe('frame generation (APP-1443)', () => {
  it('brings videos under 60 fps up to it and leaves videos at 60 fps alone', () => {
    for (const fps of [24, 25, 29.97, 30, 48, 50]) expect(needsFrameGen(fps)).toBe(true)
    for (const fps of [59.94, 60, 120]) expect(needsFrameGen(fps)).toBe(false)
  })

  it('leaves a video alone when it is not known how many frames it has', () => {
    for (const fps of [undefined, 0, -30, Number.NaN, Number.POSITIVE_INFINITY]) expect(needsFrameGen(fps)).toBe(false)
  })

  it('counts the playback rate: a video played fast enough to show 60 frames a second needs none, and 60 fps slowed down stays as it is', () => {
    expect(needsFrameGen(30, 1.5)).toBe(true)
    expect(needsFrameGen(30, 2)).toBe(false)
    expect(needsFrameGen(24, 2.5)).toBe(false)
    expect(needsFrameGen(60, 0.5)).toBe(false)
    expect(needsFrameGen(30, 0)).toBe(false)
  })

  it('generates frames at the video size up to 1080p worth of pixels, and keeps the shape of a larger video', () => {
    expect(frameGenSize(1920, 1080)).toEqual({ width: 1920, height: 1080 })
    expect(frameGenSize(1080, 1920)).toEqual({ width: 1080, height: 1920 })
    expect(frameGenSize(640, 360)).toEqual({ width: 640, height: 360 })
    expect(frameGenSize(3840, 2160)).toEqual({ width: 1920, height: 1080 })
    const wide = frameGenSize(3440, 1440)
    expect(wide.width * wide.height).toBeLessThanOrEqual(FRAME_GEN_MAX_PIXELS)
    expect(wide.width % 2).toBe(0)
    expect(wide.height % 2).toBe(0)
    expect(wide.width / wide.height).toBeCloseTo(3440 / 1440, 1)
  })

  it('measures the frame rate from presented media times, through dropped frames, seeks and repeats', () => {
    const at = (fps: number, count: number, start = 0) => Array.from({ length: count }, (_, index) => start + index / fps)
    expect(fpsFromMediaTimes(at(30, 16))).toBeCloseTo(30, 3)
    expect(fpsFromMediaTimes(at(24, 16))).toBeCloseTo(24, 3)
    // two frames the compositor dropped, a repeated frame and a seek
    const times = at(30, 16)
    times.splice(5, 1)
    times.splice(9, 1)
    times.splice(3, 0, times[3]!)
    times.push(42, 42 + 1 / 30)
    expect(fpsFromMediaTimes(times)).toBeCloseTo(30, 3)
    expect(fpsFromMediaTimes(at(30, 5))).toBeUndefined()
  })
})
