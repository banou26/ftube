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

const { PLAY_SYNC_INTERVAL_MS, shallowEqualPlayerState, usePlayerState } = await import('../../../src/player/use-player-state')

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
  let nowMs = 1_000
  let frames: { id: number, cb: FrameRequestCallback }[]
  let nextFrameId = 1

  beforeEach(() => {
    currentState = undefined
    setStateCalls.length = 0
    effectCleanups.length = 0
    nowMs = 1_000
    frames = []
    nextFrameId = 1
    vi.spyOn(performance, 'now').mockImplementation(() => nowMs)
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      const id = nextFrameId++
      frames.push({ id, cb })
      return id
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      frames = frames.filter((item) => item.id !== id)
    })
  })

  afterEach(() => {
    while (effectCleanups.length > 0) effectCleanups.pop()?.()
    vi.restoreAllMocks()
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

  it('stops idle rAF polling while paused on a VOD and restarts on play', () => {
    const video = new FakeVideo()
    usePlayerState(video as unknown as HTMLVideoElement, undefined)

    // Initial sync sets state once; paused VOD schedules no rAF loop.
    expect(setStateCalls.filter((call) => call.changed)).toHaveLength(1)
    expect(frames).toHaveLength(0)

    // Playing restarts rAF polling.
    video.paused = false
    nowMs += 10
    video.dispatchEvent(new Event('play'))
    expect(frames).toHaveLength(1)

    // Pausing stops rAF polling again.
    video.paused = true
    video.dispatchEvent(new Event('pause'))
    expect(frames).toHaveLength(0)
  })

  it('throttles playing rAF state commits to PLAY_SYNC_INTERVAL_MS while keeping seeking immediate', () => {
    const video = new FakeVideo()
    video.paused = false
    usePlayerState(video as unknown as HTMLVideoElement, undefined)

    const initialCommits = setStateCalls.filter((call) => call.changed).length
    expect(frames).toHaveLength(1)

    // Within throttle window, advancing currentTime does not trigger setState.
    nowMs += PLAY_SYNC_INTERVAL_MS - 50
    video.currentTime = 1.5
    frames.shift()!.cb(0)
    expect(setStateCalls).toHaveLength(initialCommits)
    expect(frames).toHaveLength(1)

    // Reaching PLAY_SYNC_INTERVAL_MS commits the new time.
    nowMs += 60
    video.currentTime = 2.0
    frames.shift()!.cb(0)
    expect(setStateCalls.filter((call) => call.changed)).toHaveLength(initialCommits + 1)
    expect(currentState?.currentTime).toBe(2.0)

    // When identical snapshot repeats on another interval, state reference is preserved.
    const callsBeforeRepeat = setStateCalls.length
    nowMs += PLAY_SYNC_INTERVAL_MS
    frames.shift()!.cb(0)
    expect(setStateCalls.length).toBe(callsBeforeRepeat + 1)
    expect(setStateCalls.at(-1)!.changed).toBe(false)

    // While seeking, every rAF tick commits immediately without waiting PLAY_SYNC_INTERVAL_MS.
    const commitsBeforeSeek = setStateCalls.filter((call) => call.changed).length
    video.seeking = true
    nowMs += 16
    video.currentTime = 45.0
    frames.shift()!.cb(0)
    expect(setStateCalls.filter((call) => call.changed)).toHaveLength(commitsBeforeSeek + 1)
    expect(currentState?.currentTime).toBe(45.0)
  })

  it('keeps polling once per second on a paused live stream', () => {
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
    const initialCommits = setStateCalls.filter((call) => call.changed).length
    expect(frames).toHaveLength(1)

    nowMs += 500
    seekEnd = 101
    frames.shift()!.cb(0)
    expect(setStateCalls.filter((call) => call.changed)).toHaveLength(initialCommits)

    nowMs += 600
    seekEnd = 102
    frames.shift()!.cb(0)
    expect(setStateCalls.filter((call) => call.changed)).toHaveLength(initialCommits + 1)
    expect(currentState?.liveWindow).toEqual({ start: 0, end: 102 })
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
