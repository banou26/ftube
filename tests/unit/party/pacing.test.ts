import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'

import { paced, patient } from '../../../src/party/pacing'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

it('runs at once, then once a second however often it is called, and once more for the last call', () => {
  const work = vi.fn()
  const run = paced(work, 1_000)
  run()
  expect(work).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(5_000)
  expect(work).toHaveBeenCalledTimes(1)
  // a loop: each run moves the video, which calls it again
  work.mockImplementation(() => { setTimeout(run, 30) })
  run()
  vi.advanceTimersByTime(10_000)
  expect(work.mock.calls.length).toBeLessThan(13)
  expect(work.mock.calls.length).toBeGreaterThan(9)
  run.stop()
  const runs = work.mock.calls.length
  vi.advanceTimersByTime(5_000)
  expect(work).toHaveBeenCalledTimes(runs)
})

/** A `<video>` as far as `patient` reads one. */
const createVideo = () => {
  const element = Object.assign(new EventTarget(), {
    HAVE_NOTHING: 0, HAVE_METADATA: 1, HAVE_CURRENT_DATA: 2, readyState: 4, paused: false, currentTime: 0, playbackRate: 1,
  })
  const on = vi.spyOn(element, 'addEventListener')
  const off = vi.spyOn(element, 'removeEventListener')
  return {
    video: element as unknown as HTMLVideoElement,
    now: (type: string, state: Partial<typeof element>) => {
      Object.assign(element, state)
      element.dispatchEvent(new Event(type))
    },
    listeners: () => on.mock.calls.length - off.mock.calls.length,
  }
}

const watch = () => {
  const tell = vi.fn()
  const { video, now, listeners } = createVideo()
  const report = patient(video, tell, 1_000)
  return { video, now, listeners, report, said: () => tell.mock.calls.splice(0).map(([{ paused, time, rate }]) => [time, paused, rate]) }
}

it('tells a player that has nothing to play as paused where it is after a while, and again once it goes on', () => {
  const { now, said } = watch()
  now('waiting', { currentTime: 30, readyState: 2, playbackRate: 1.5 })
  vi.advanceTimersByTime(900)
  expect(said()).toEqual([])
  vi.advanceTimersByTime(200)
  expect(said()).toEqual([[30, true, 1.5]])
  now('playing', { readyState: 3 })
  expect(said()).toEqual([[30, false, 1.5]])
  vi.advanceTimersByTime(20_000)
  expect(said()).toEqual([])
})

it('says nothing of a short hiccup but that it goes on', () => {
  const { now, said } = watch()
  now('waiting', { currentTime: 30, readyState: 2 })
  vi.advanceTimersByTime(500)
  now('playing', { readyState: 4 })
  vi.advanceTimersByTime(20_000)
  expect(said()).toEqual([[30, false, 1]])
})

it('waits once for a player that is moved again while it loads', () => {
  const { now, said } = watch()
  now('waiting', { currentTime: 30, readyState: 1 })
  vi.advanceTimersByTime(800)
  now('waiting', { currentTime: 90 })
  vi.advanceTimersByTime(5_000)
  expect(said()).toEqual([[90, true, 1]])
})

it('does not tell the 0 a player that starts again stands at', () => {
  const { report, video, said } = watch()
  // a player that starts again is emptied, knows its length, and only then goes to its place
  for (const paused of [true, false]) {
    Object.assign(video, { paused, currentTime: 0, readyState: 1 })
    report()
    Object.assign(video, { currentTime: 44 })
    vi.advanceTimersByTime(300)
    expect(said()).toEqual([])
    Object.assign(video, { readyState: 4 })
    report()
    expect(said()).toEqual([[44, paused, 1]])
  }
  // one that is gone for good leaves the others where they are
  Object.assign(video, { currentTime: 0, readyState: 0 })
  report()
  vi.advanceTimersByTime(5_000)
  expect(said()).toEqual([])
})

it('tells a pause at once, and nothing after it stopped', () => {
  const { now, report, listeners, said } = watch()
  now('pause', { paused: true, currentTime: 12, readyState: 2 })
  report()
  expect(said()).toEqual([[12, true, 1]])
  now('waiting', { paused: false })
  report.stop()
  vi.advanceTimersByTime(5_000)
  expect(said()).toEqual([])
  expect(listeners()).toBe(0)
})
