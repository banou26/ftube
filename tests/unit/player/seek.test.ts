import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { clearSeek, holdWatchSeeks, playheadAt, registerSeek, seekTo } from '../../../src/player/seek'

describe('seeking while Watch starts', () => {
  afterEach(() => {
    clearSeek('first')
    clearSeek('second')
  })

  it('delivers just the last valid request once, including zero and the transcript playback choice', () => {
    const leave = holdWatchSeeks('first')
    const seek = vi.fn()
    expect(seekTo('first', 64)).toBe(true)
    expect(seekTo('first', 0, false)).toBe(true)
    expect(seekTo('first', -1)).toBe(false)
    expect(seekTo('first', Number.NaN)).toBe(false)
    expect(seekTo('second', 42)).toBe(false)
    expect(playheadAt('first')).toBeUndefined()

    clearSeek('first')
    registerSeek('first', seek, () => 0)
    clearSeek('first')
    registerSeek('first', seek, () => 0)
    expect(seek.mock.calls).toEqual([[0, false]])
    expect(seekTo('first', 15)).toBe(true)
    expect(seek.mock.calls).toEqual([[0, false], [15, true]])
    leave()
  })

  it('drops a pending seek on departure and keeps a newer page safe from late cleanup', () => {
    const seek = vi.fn()
    const leave = holdWatchSeeks('first')
    seekTo('first', 64)
    leave()
    expect(seekTo('first', 12)).toBe(false)
    registerSeek('first', seek, () => 0)
    expect(seek).not.toHaveBeenCalled()

    const old = holdWatchSeeks('second')
    expect(seekTo('second', 55)).toBe(true)
    const latest = holdWatchSeeks('second')
    old()
    registerSeek('second', seek, () => 0)
    expect(seek).not.toHaveBeenCalled()
    clearSeek('second')
    expect(seekTo('second', 30)).toBe(true)
    clearSeek('first')
    registerSeek('second', seek, () => 0)
    expect(seek.mock.calls).toEqual([[30, true]])
    latest()
  })
})
