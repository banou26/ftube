import type { PlaybackState } from '@banou/watch-together/playback'

import { advance } from '@banou/watch-together/playback'
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'

import { keepUp } from '../../../src/party/keep-up'

beforeEach(() => { vi.useFakeTimers({ now: 1_700_000_000_000 }) })
afterEach(() => { vi.useRealTimers() })

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)

/** A `<video>` that plays on this clock, and loads for `loads` ms after each jump. */
class FakeVideo extends EventTarget {
  readyState = 4
  paused = false
  ended = false
  seeking = false
  playbackRate = 1
  defaultPlaybackRate = 1
  jumps = 0
  #time = 0

  constructor(public loads: number, public duration = 600) {
    super()
    setInterval(() => {
      if (this.paused || this.seeking) return
      this.#time = Math.min(this.#time + 0.05 * this.playbackRate, this.duration)
      if (this.#time < this.duration) return
      this.paused = this.ended = true
      this.#tell('ended')
    }, 50)
  }

  get currentTime() { return this.#time }
  set currentTime(time) {
    this.#time = time
    this.jumps++
    this.seeking = true
    setTimeout(() => {
      this.seeking = false
      this.#tell('seeked')
      if (!this.paused) this.#tell('playing')
    }, this.loads)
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
const guest = (video: FakeVideo, time: number) => {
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
  }, paused)
  return {
    paused,
    setPlayer,
    behind: () => now().time - video.currentTime,
    leaderEnds: (at: number) => {
      leader = { paused: true, time: at, rate: 1, at: Date.now() }
      for (const listener of listeners) listener(false)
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
