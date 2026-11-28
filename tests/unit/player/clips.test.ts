import { describe, expect, it } from 'vite-plus/test'

import {
  clampClipRange,
  clipPlayAction,
  clipRailSpan,
  clipTickAction,
  clipToTrimRange,
  formatClipQueryValue,
  formatClipRangeLabel,
  formatClipTime,
  parseClipParams,
  parseClipSeconds,
  sameClipRange,
  setClipParams,
  trimRangeToClip,
} from '../../../src/player/clips'

describe('clip timestamp and query parsing', () => {
  it('parses decimal seconds, YouTube duration tokens, and clock notations', () => {
    expect(parseClipSeconds('0')).toBe(0)
    expect(parseClipSeconds('12')).toBe(12)
    expect(parseClipSeconds('12.5')).toBe(12.5)
    expect(parseClipSeconds('15s')).toBe(15)
    expect(parseClipSeconds('1m30s')).toBe(90)
    expect(parseClipSeconds('1h2m3s')).toBe(3723)
    expect(parseClipSeconds('1:30')).toBe(90)
    expect(parseClipSeconds('1:02:03.5')).toBe(3723.5)
  })

  it('rejects empty, negative, malformed, or out-of-range clock values', () => {
    for (const bad of ['', '   ', '-5', 'abc', '1:60', '1:65', '1:02:60', '1.5:10', '1:2:3:4', null, undefined]) {
      expect(parseClipSeconds(bad)).toBeUndefined()
    }
  })

  it('validates start and end query params with 0 <= start < end', () => {
    expect(parseClipParams('v=abc&start=0&end=10')).toEqual({ start: 0, end: 10 })
    expect(parseClipParams('v=abc&start=4.5&end=12.75')).toEqual({ start: 4.5, end: 12.75 })
    expect(parseClipParams('v=abc&start=1:05&end=1:20')).toEqual({ start: 65, end: 80 })
    expect(parseClipParams('v=abc&start=10')).toBeUndefined()
    expect(parseClipParams('v=abc&end=10')).toBeUndefined()
    expect(parseClipParams('v=abc&start=10&end=10')).toBeUndefined()
    expect(parseClipParams('v=abc&start=12&end=10')).toBeUndefined()
    expect(parseClipParams('v=abc&start=-2&end=10')).toBeUndefined()
  })
})

describe('clip clamping and serialization', () => {
  it('clamps out-of-bounds ranges cleanly within video duration', () => {
    expect(clampClipRange({ start: 4, end: 12 }, 30)).toEqual({ start: 4, end: 12 })
    expect(clampClipRange({ start: 5, end: 40 }, 12)).toEqual({ start: 5, end: 12 })
    expect(clampClipRange({ start: 11.8, end: 25 }, 12)).toEqual({ start: 11, end: 12 })
    expect(clampClipRange({ start: 25, end: 40 }, 12)).toEqual({ start: 11, end: 12 })
    expect(clampClipRange({ start: -3, end: 6 }, 12)).toEqual({ start: 0, end: 6 })
    expect(clampClipRange({ start: 2, end: 2.5 }, 12)).toEqual({ start: 2, end: 2.5 })
    expect(clampClipRange({ start: 0, end: 5 }, 0.4)).toEqual({ start: 0, end: 0.4 })
    expect(clampClipRange({ start: 10, end: 5 }, 30)).toBeUndefined()
    expect(clampClipRange({ start: 2, end: 8 }, 0)).toBeUndefined()
  })

  it('serializes clean query values and toggles URL clip parameters', () => {
    expect(formatClipQueryValue(12)).toBe('12')
    expect(formatClipQueryValue(4.25)).toBe('4.25')
    expect(formatClipQueryValue(10.30000001)).toBe('10.3')

    const params = new URLSearchParams('v=dQw4w9WgXcQ&t=45')
    setClipParams(params, { start: 0, end: 14 })
    expect(params.toString()).toBe('v=dQw4w9WgXcQ&start=0&end=14')

    setClipParams(params, undefined)
    expect(params.toString()).toBe('v=dQw4w9WgXcQ')
  })

  it('converts between ClipRange and TrimRange and formats UI labels cleanly', () => {
    const clip = { start: 4, end: 12 }
    expect(clipToTrimRange(clip)).toEqual({ startMs: 4000, endMs: 12000 })
    expect(trimRangeToClip({ startMs: 4000, endMs: 12500 })).toEqual({ start: 4, end: 12.5 })
    expect(formatClipTime(65)).toBe('1:05')
    expect(formatClipRangeLabel(clip)).toBe('0:04 - 0:12')
    expect(sameClipRange(clip, { start: 4, end: 12 })).toBe(true)
    expect(sameClipRange(clip, { start: 4, end: 13 })).toBe(false)
    expect(sameClipRange(undefined, undefined)).toBe(true)
  })
})

describe('clip scrubber span and playback enforcement', () => {
  it('computes percentage spans for highlighting clips along the seek rail', () => {
    expect(clipRailSpan({ start: 10, end: 25 }, { base: 0, duration: 100, end: 100 })).toEqual({
      startPct: 10,
      endPct: 25,
    })
    expect(clipRailSpan({ start: 150, end: 250 }, { base: 100, duration: 200, end: 300 })).toEqual({
      startPct: 25,
      endPct: 75,
    })
    expect(clipRailSpan({ start: 10, end: 25 }, { base: 50, duration: 100, end: 150 })).toBeUndefined()
  })

  it('loops at end, clamps below start, ignores active seeking, and honors floorSlack', () => {
    const clip = { start: 10, end: 20 }
    expect(clipTickAction(clip, 14)).toEqual({ type: 'none' })
    expect(clipTickAction(clip, 9.85)).toEqual({ type: 'none' })
    expect(clipTickAction(clip, 9.5)).toEqual({ type: 'clamp', to: 10 })
    expect(clipTickAction(clip, 9.5, { floorSlack: 0.6 })).toEqual({ type: 'none' })
    expect(clipTickAction(clip, 19.96)).toEqual({ type: 'loop', to: 10 })
    expect(clipTickAction(clip, 22)).toEqual({ type: 'loop', to: 10 })
    expect(clipTickAction(clip, 15, { ended: true })).toEqual({ type: 'loop', to: 10 })
    expect(clipTickAction(clip, 25, { seeking: true })).toEqual({ type: 'none' })

    expect(clipPlayAction(clip, 12)).toBeUndefined()
    expect(clipPlayAction(clip, 9.5)).toBe(10)
    expect(clipPlayAction(clip, 20)).toBe(10)
    expect(clipPlayAction(clip, Number.NaN)).toBe(10)
  })
})
