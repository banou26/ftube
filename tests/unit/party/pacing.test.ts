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

it('tells a video that buffers for long as paused where it is, and nothing extra for a short hiccup', () => {
  const tell = vi.fn()
  const video = { playbackRate: 1 }
  const report = patient(video, tell, 1_000)
  const at = (time: number) => ({ paused: false, time, rate: 1, at: Date.now() })
  const said = () => tell.mock.calls.map(([state]) => [state.time, state.paused])
  video.playbackRate = 0
  report(at(10))
  vi.advanceTimersByTime(700)
  video.playbackRate = 1
  report(at(10))
  vi.advanceTimersByTime(20_000)
  expect(said()).toEqual([[10, false], [10, false]])

  tell.mockClear()
  video.playbackRate = 0
  report(at(30))
  vi.advanceTimersByTime(20_000)
  // a seek meanwhile is told at once
  report(at(90))
  vi.advanceTimersByTime(20_000)
  video.playbackRate = 1
  report(at(90))
  expect(said()).toEqual([[30, false], [30, true], [90, false], [90, true], [90, false]])

  tell.mockClear()
  video.playbackRate = 0
  report(at(95))
  report.stop()
  vi.advanceTimersByTime(20_000)
  expect(said()).toEqual([[95, false]])
})
