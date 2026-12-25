import type { PlaybackRefusal } from '../../../src/frame/protocol'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { followRefusal, startText } from '../../../src/player/coming'

const engine = vi.hoisted(() => ({ askRefusal: vi.fn<(videoId: string) => Promise<unknown>>() }))

vi.mock('../../../src/engine/client', () => ({ startEngine: async () => engine }))

const SECOND = 1_000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE

const coming = (startsIn: number, more: Partial<PlaybackRefusal> = {}): PlaybackRefusal =>
  ({ status: 'LIVE_STREAM_OFFLINE', title: 'Live soon', startsAt: Date.now() + startsIn, pollMs: 15 * SECOND, final: false, ...more })

describe('startText', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('names the day and the hour, and the year where it is far off, as youtube.com does', () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 25) })
    expect(startText(+new Date(2026, 11, 28, 6))).toMatch(/^December 28 at 6:00\sAM$/)
    expect(startText(+new Date(2027, 2, 14, 15, 5))).toMatch(/^March 14 at 3:05\sPM$/)
    expect(startText(+new Date(2027, 6, 7, 21))).toMatch(/^July 7, 2027 at 9:00\sPM$/)
  })
})

describe('followRefusal', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    engine.askRefusal.mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it.each([
    ['two days before', 48 * HOUR, 5 * MINUTE],
    ['an hour before', HOUR, 3 * MINUTE],
    ['minutes before', 3 * MINUTE, 15 * SECOND],
    ['when it is late', -HOUR, 15 * SECOND],
  ])('asks again %s, neither more often than YouTube does nor much too late', async (_when, startsIn, wait) => {
    engine.askRefusal.mockResolvedValue(undefined)
    const onAnswer = vi.fn()
    followRefusal('stream', onAnswer, coming(startsIn))
    await vi.advanceTimersByTimeAsync(wait - 1)
    expect(engine.askRefusal).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(engine.askRefusal).toHaveBeenCalledExactlyOnceWith('stream')
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith(undefined)
    // it plays now
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(engine.askRefusal).toHaveBeenCalledOnce()
  })

  it('waits as long as YouTube asks for', async () => {
    followRefusal('stream', () => {}, coming(MINUTE, { pollMs: 40 * SECOND }))
    await vi.advanceTimersByTimeAsync(40 * SECOND - 1)
    expect(engine.askRefusal).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(engine.askRefusal).toHaveBeenCalledOnce()
  })

  it('goes on after a question that fails and an answer another try can change', async () => {
    const soon = coming(MINUTE)
    engine.askRefusal
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ status: 'LOGIN_REQUIRED', title: 'Sign in to confirm you’re not a bot', final: false })
      .mockResolvedValueOnce(soon)
      .mockResolvedValueOnce(undefined)
    const onAnswer = vi.fn()
    followRefusal('stream', onAnswer, soon)
    await vi.advanceTimersByTimeAsync(30 * SECOND)
    expect(engine.askRefusal).toHaveBeenCalledTimes(2)
    expect(onAnswer).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(30 * SECOND)
    expect(onAnswer.mock.calls).toEqual([[soon], [undefined]])
  })

  it('asks at once about a video of which nothing is known, and once where YouTube has it no more', async () => {
    const gone = { status: 'ERROR', title: 'Video unavailable', final: true }
    engine.askRefusal.mockResolvedValue(gone)
    const onAnswer = vi.fn()
    followRefusal('gone', onAnswer)
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith(gone)
    expect(engine.askRefusal).toHaveBeenCalledOnce()
  })

  it('says and asks nothing more once it is stopped', async () => {
    const answer = Promise.withResolvers<undefined>()
    engine.askRefusal.mockReturnValue(answer.promise)
    const onAnswer = vi.fn()
    const stop = followRefusal('stream', onAnswer)
    await vi.advanceTimersByTimeAsync(0)
    stop()
    answer.resolve(undefined)
    followRefusal('stream', onAnswer, coming(MINUTE))()
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(onAnswer).not.toHaveBeenCalled()
    expect(engine.askRefusal).toHaveBeenCalledOnce()
  })
})
