import type { PlaybackState } from '@banou/watch-together/playback'

import { advance } from '@banou/watch-together/playback'
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'

import { keepUp, lead } from '../../../src/party/keep-up'
import { claimPreviewAudio, registerPrimaryPlayer, releasePreviewAudio, resetAudioCoordinator } from '../../../src/player/audio-coordinator'
import { setClipPlaybackSuspended } from '../../../src/player/session'

beforeEach(() => { vi.useFakeTimers({ now: 1_700_000_000_000 }) })
afterEach(() => {
  vi.useRealTimers()
  resetAudioCoordinator()
  setClipPlaybackSuspended(false)
})

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)

/** A `<video>` that plays on this clock, and loads for `loads` ms after each jump, unless it has that already: `ahead` s from where it is. */
class FakeVideo extends EventTarget {
  readonly HAVE_NOTHING = 0
  readonly HAVE_METADATA = 1
  readonly HAVE_CURRENT_DATA = 2
  readyState = 4
  paused = false
  ended = false
  seeking = false
  muted = false
  volume = 1
  playbackRate = 1
  defaultPlaybackRate = 1
  jumps = 0
  ahead = 0
  #time = 0
  #loaded = 0

  constructor(public loads: number, public duration = 600) {
    super()
    setInterval(() => {
      if (this.paused || this.seeking) return
      this.#time = Math.min(this.#time + 0.05 * this.playbackRate, this.duration)
      this.#loaded = this.#time + this.ahead
      if (this.#time < this.duration) return
      this.paused = this.ended = true
      this.#tell('ended')
    }, 50)
  }

  get buffered() { return { length: this.seeking ? 0 : 1, start: () => this.#time, end: () => this.#loaded } }

  get currentTime() { return this.#time }
  set currentTime(time) {
    const has = this.#time <= time && time < this.#loaded
    this.#time = time
    this.jumps++
    this.seeking = true
    setTimeout(() => {
      this.#loaded = time + this.ahead
      this.seeking = false
      this.#tell('seeked')
      if (!this.paused) this.#tell('playing')
    }, has ? 20 : this.loads)
  }

  play = async () => {
    this.paused = false
    this.#tell('play')
  }
  pause = () => {
    this.paused = true
    this.#tell('pause')
  }

  #tell = (type: string) => this.dispatchEvent(new Event(type))
}

/** A guest whose player follows a leader that is at `time`. */
const guest = (video: FakeVideo, time: number, waitsForPress?: () => boolean) => {
  const listeners = new Set<(exact: boolean) => void>()
  const [paused, setPlayer] = [vi.fn(), vi.fn()]
  let leader: PlaybackState = { paused: false, time, rate: 1, at: Date.now() }
  const now = () => advance(leader, leader.at, Date.now())
  keepUp(video as unknown as HTMLVideoElement, 'abc', {
    player: now,
    onPlayer: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    setPlayer,
  }, paused, waitsForPress)
  return {
    paused,
    setPlayer,
    behind: () => now().time - video.currentTime,
    leaderEnds: (at: number) => {
      leader = { paused: true, time: at, rate: 1, at: Date.now() }
      for (const listener of listeners) listener(false)
    },
    leaderJumps: (time: number) => {
      leader = { paused: false, time, rate: 1, at: Date.now() }
      for (const listener of listeners) listener(true)
    },
  }
}

it('puts a video that had to load for two seconds where the leader is, with one more jump', async () => {
  const video = new FakeVideo(2_000)
  const { behind } = guest(video, 100)
  await pass(1_900)
  expect(behind()).toBeGreaterThan(1.8)
  await pass(5_000)
  expect(Math.abs(behind())).toBeLessThan(0.5)
  await pass(60_000)
  expect(Math.abs(behind())).toBeLessThan(0.5)
  expect(video.jumps).toBe(2)
})

it('is with the leader as soon as it plays, whatever it had to load for, and after each jump of the leader', async () => {
  const video = new FakeVideo(1_100)
  video.ahead = 5
  const { behind, leaderJumps } = guest(video, 100)
  await pass(1_050)
  expect(behind()).toBeGreaterThan(1)
  await pass(1_000)
  expect(Math.abs(behind())).toBeLessThan(0.1)
  expect(video.jumps).toBe(2)
  await pass(30_000)
  // there only a moment is loaded at first
  video.ahead = 0.5
  leaderJumps(400)
  await pass(1_200)
  expect(behind()).toBeGreaterThan(1)
  video.ahead = 5
  await pass(1_100)
  expect(Math.abs(behind())).toBeLessThan(0.1)
  await pass(60_000)
  expect(video).toMatchObject({ jumps: 4, playbackRate: 1 })
})

it('moves a video along that waits for a press, asks it for no start, and has it with the leader right after the press', async () => {
  const video = new FakeVideo(200)
  video.ahead = 5
  video.paused = true
  const press = video.play
  const asked = vi.fn(press)
  video.play = asked
  const { behind } = guest(video, 100, () => true)
  await pass(5_600)
  expect(asked).not.toHaveBeenCalled()
  expect(behind()).toBeLessThan(1.5)
  await press()
  await pass(1_100)
  expect(video.paused).toBe(false)
  expect(Math.abs(behind())).toBeLessThan(0.1)
})

it('puts a video that stopped to load for two seconds where the leader is', async () => {
  const video = new FakeVideo(200)
  const { behind, setPlayer } = guest(video, 100)
  await pass(20_000)
  // for a leader that has to ask where the others are
  expect(setPlayer).toHaveBeenLastCalledWith('abc', expect.objectContaining({ paused: false, time: expect.closeTo(video.currentTime, -1) }))
  video.seeking = true
  await pass(2_000)
  video.seeking = false
  expect(behind()).toBeGreaterThan(1.8)
  await pass(10_000)
  expect(Math.abs(behind())).toBeLessThan(0.5)
})

it('ends a video with the leader’s, near its end or not', async () => {
  for (const time of [119, 60]) {
    const video = new FakeVideo(20, 120)
    const { paused, leaderEnds } = guest(video, time)
    await pass(700)
    leaderEnds(120)
    // a leader with a playlist goes on to the next video at once
    await pass(100)
    expect(video).toMatchObject({ ended: true, currentTime: 120 })
    expect(paused).not.toHaveBeenCalled()
  }
})

it('stops with a leader who pauses near the end', async () => {
  const video = new FakeVideo(0, 120)
  const { paused, leaderEnds } = guest(video, 119)
  await pass(300)
  leaderEnds(119.4)
  expect(video.paused).toBe(true)
  expect(paused).toHaveBeenCalledOnce()
})

it('does not stop the others while a card’s preview has the sound of the leader, which is with them again afterwards', async () => {
  const video = new FakeVideo(20)
  const setPlayer = vi.fn<(videoId: string, state?: PlaybackState) => void>()
  registerPrimaryPlayer({ id: 'abc', video, docked: true })
  const stop = lead(video as unknown as HTMLVideoElement, 'abc', { setPlayer, onPlace: () => () => {} })
  const others = () => {
    const state = setPlayer.mock.lastCall![1]!
    return advance(state, state.at, Date.now())
  }
  await pass(12_000)
  expect(others()).toMatchObject({ paused: false, time: expect.closeTo(12, 0) })
  claimPreviewAudio(1, () => {})
  await pass(8_000)
  expect(video.paused).toBe(true)
  expect(others()).toMatchObject({ paused: false, time: expect.closeTo(20, 0) })
  releasePreviewAudio(1)
  await pass(1_000)
  expect(video).toMatchObject({ paused: false, currentTime: expect.closeTo(21, 0) })
  expect(setPlayer.mock.calls.filter(([, state]) => state?.paused)).toEqual([])
  // its own pause is theirs
  video.pause()
  await pass(100)
  expect(others()).toMatchObject({ paused: true, time: expect.closeTo(21, 0) })
  stop()
  expect(setPlayer).toHaveBeenLastCalledWith('abc')
})

it('takes nobody along to a clip that somebody cuts, who is with the others again afterwards', async () => {
  const video = new FakeVideo(20)
  const setPlayer = vi.fn<(videoId: string, state?: PlaybackState) => void>()
  lead(video as unknown as HTMLVideoElement, 'abc', { setPlayer, onPlace: () => () => {} })
  const guests = new FakeVideo(20)
  const { behind } = guest(guests, 100)
  await pass(12_000)
  setClipPlaybackSuspended(true)
  video.currentTime = guests.currentTime = 300
  await pass(8_000)
  const state = setPlayer.mock.lastCall![1]!
  expect(advance(state, state.at, Date.now())).toMatchObject({ paused: false, time: expect.closeTo(20, 0) })
  expect(guests.currentTime).toBeCloseTo(308, 0)
  // the Share window puts it back to where the clip was begun
  video.currentTime = 12
  guests.currentTime = 112
  setClipPlaybackSuspended(false)
  await pass(1_000)
  expect(video.currentTime).toBeCloseTo(21, 0)
  expect(Math.abs(behind())).toBeLessThan(0.5)
})
