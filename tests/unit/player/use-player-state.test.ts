import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import type shaka from 'shaka-player/dist/shaka-player.dash-es2021'

import type { PlayerState } from '../../../src/player/use-player-state'

let currentState: PlayerState | undefined
const setStateCalls: { changed: boolean, state: PlayerState }[] = []
const effectCleanups: (() => void)[] = []

vi.mock('preact/hooks', () => ({
  useState: <T>(initial: T) => {
    currentState ??= initial as unknown as PlayerState
    const setState = (updater: T | ((prev: T) => T)) => {
      const prev = currentState as unknown as T
      const next = typeof updater === 'function' ? (updater as (prev: T) => T)(prev) : updater
      const changed = !Object.is(next, prev)
      currentState = next as unknown as PlayerState
      setStateCalls.push({ changed, state: currentState })
    }
    return [currentState as unknown as T, setState] as const
  },
  useEffect: (fn: () => void | (() => void)) => {
    const cleanup = fn()
    if (typeof cleanup === 'function') effectCleanups.push(cleanup)
  },
}))

const { shallowEqualPlayerState, usePlayerState } = await import('../../../src/player/use-player-state')

class FakeVideo extends EventTarget {
  paused = true
  ended = false
  currentTime = 0
  duration = 120
  buffered = { length: 1, start: () => 0, end: () => 30 }
  volume = 1
  muted = false
  playbackRate = 1
  seeking = false
  videoWidth = 1920
  videoHeight = 1080
}

const baseState = (): PlayerState => ({
  paused: false,
  ended: false,
  currentTime: 10,
  duration: 120,
  buffered: 30,
  volume: 1,
  muted: false,
  playbackRate: 1,
  buffering: false,
  seeking: false,
  videoWidth: 1920,
  videoHeight: 1080,
  videoFps: 60,
  videoTrackId: '399',
  liveWindow: { start: 0, end: 60 },
})

describe('usePlayerState and shallowEqualPlayerState', () => {
  beforeEach(() => {
    currentState = undefined
    setStateCalls.length = 0
    effectCleanups.length = 0
    vi.useFakeTimers()
  })

  afterEach(() => {
    while (effectCleanups.length > 0) effectCleanups.pop()?.()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('compares PlayerState fields including liveWindow boundaries cleanly', () => {
    const a = baseState()
    const b = { ...baseState(), liveWindow: { start: 0, end: 60 } }
    expect(shallowEqualPlayerState(a, b)).toBe(true)
    expect(shallowEqualPlayerState(a, { ...b, currentTime: 10.1 })).toBe(false)
    expect(shallowEqualPlayerState(a, { ...b, liveWindow: { start: 1, end: 60 } })).toBe(false)
    expect(shallowEqualPlayerState(a, { ...b, liveWindow: undefined })).toBe(false)
  })

  it('follows the clock of the video, and asks for no frame of the page', () => {
    const requestAnimationFrame = vi.fn()
    vi.stubGlobal('requestAnimationFrame', requestAnimationFrame)
    const video = new FakeVideo()
    video.paused = false
    usePlayerState(video as unknown as HTMLVideoElement, undefined)
    const commits = () => setStateCalls.filter((call) => call.changed).length
    const before = commits()

    video.currentTime = 1.5
    video.dispatchEvent(new Event('timeupdate'))
    expect(currentState?.currentTime).toBe(1.5)
    video.dispatchEvent(new Event('timeupdate'))
    expect(commits()).toBe(before + 1)
    video.seeking = true
    video.currentTime = 45
    video.dispatchEvent(new Event('seeking'))
    expect(currentState).toMatchObject({ currentTime: 45, seeking: true })

    vi.advanceTimersByTime(5_000)
    expect(commits()).toBe(before + 2)
    expect(requestAnimationFrame).not.toHaveBeenCalled()
  })

  it('looks once a second where the edge of a live stream is, also while it is paused', () => {
    const video = new FakeVideo()
    let seekEnd = 100
    const player = {
      isLive: () => true,
      seekRange: () => ({ start: 0, end: seekEnd }),
      getVariantTracks: () => [],
      addEventListener: () => {},
      removeEventListener: () => {},
    } as unknown as shaka.Player

    usePlayerState(video as unknown as HTMLVideoElement, player)
    seekEnd = 101
    vi.advanceTimersByTime(900)
    expect(currentState?.liveWindow).toEqual({ start: 0, end: 100 })
    vi.advanceTimersByTime(100)
    expect(currentState?.liveWindow).toEqual({ start: 0, end: 101 })
  })

  it('shows the resolution a switch goes to while the picture before it still drains', () => {
    const video = new FakeVideo()
    video.videoWidth = 3840
    video.videoHeight = 2160
    let height = 2160
    const player = Object.assign(new EventTarget(), {
      isLive: () => false,
      getVariantTracks: () => [{ active: true, width: height * 16 / 9, height }],
    })
    usePlayerState(video as unknown as HTMLVideoElement, player as unknown as shaka.Player)
    expect(currentState?.videoHeight).toBe(2160)

    height = 720
    player.dispatchEvent(new Event('variantchanged'))
    expect(currentState).toMatchObject({ videoWidth: 1280, videoHeight: 720 })
  })
})
