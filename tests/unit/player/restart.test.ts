import { describe, expect, it } from 'vite-plus/test'

import { CANNOT_START, PLAYBACK_REFUSED, STREAM_REFUSED, UNPLAYABLE } from '../../../src/frame/protocol'
import { createRestartBudget, createStallWatch, isStreamRefusal, isTerminalSessionError, resetsEngine, VOD_STALLED } from '../../../src/player/restart'

describe('resetsEngine', () => {
  it('keeps the current account and engine when just the watch page is missing', () => {
    expect(resetsEngine(new Error('youtube: the watch page returned 404'))).toBe(false)
    expect(resetsEngine(new Error('youtube: the watch page returned 503'))).toBe(true)
  })

  it('keeps the engine, and the live chat in it, for a live session\'s own errors', () => {
    expect(resetsEngine(new Error('youtube: live segment 1348870 was not delivered'))).toBe(false)
    expect(resetsEngine(new Error('youtube: live segment 1348872 is older than the session window'))).toBe(false)
    expect(resetsEngine(new Error('youtube: live session playback:2 has no delivered segments'))).toBe(false)
  })

  it('keeps it for a stream that has not begun, and no other refusal', () => {
    const refusal = (status: string) => new Error(`${PLAYBACK_REFUSED}${JSON.stringify({ status, title: 'Not now', final: false })}`)
    expect(resetsEngine(refusal('LIVE_STREAM_OFFLINE'))).toBe(false)
    expect(resetsEngine(refusal('LOGIN_REQUIRED'))).toBe(true)
  })

  it('still replaces it for other source errors, and not for its own faults, which replace it already', () => {
    expect(resetsEngine(new Error('youtube: SABR stream status 2 after 3 attempts'))).toBe(true)
    expect(resetsEngine(new Error('yt-client: requestSegment timed out after 20s of inactivity'))).toBe(false)
  })
})

describe('createRestartBudget', () => {
  it('allows three restarts in a row, then gives up', () => {
    const restarts = createRestartBudget()
    expect([restarts.spend(), restarts.spend(), restarts.spend(), restarts.spend()]).toEqual([true, true, true, false])
  })

  it('starts the count again after 30 s of real play', () => {
    const restarts = createRestartBudget()
    restarts.spend()
    restarts.spend()
    restarts.spend()
    for (let time = 0; time <= 30; time += 0.25) restarts.progress(1_000 + time)
    expect(restarts.used).toBe(0)
    expect([restarts.spend(), restarts.spend(), restarts.spend(), restarts.spend()]).toEqual([true, true, true, false])
  })

  it('does not count jumps over missing media or a stopped clock as play', () => {
    const restarts = createRestartBudget()
    restarts.spend()
    restarts.spend()
    restarts.spend()
    for (let time = 0; time <= 60; time += 5) restarts.progress(time)
    for (let tick = 0; tick < 100; tick += 1) restarts.progress(60)
    expect(restarts.spend()).toBe(false)
  })
})

describe('a refused playback', () => {
  it('is told apart from the errors a restart can fix', () => {
    expect(isStreamRefusal(new Error(`${STREAM_REFUSED} (SABR stream status 2 after 3 attempts)`))).toBe(true)
    expect(isStreamRefusal(new Error('youtube: SABR stream status 2 after 3 attempts'))).toBe(false)
    expect(isStreamRefusal(`${STREAM_REFUSED} (segment returned 403)`)).toBe(false)
  })

  it('is also a watch page that YouTube holds back, and no other failure of that page (APP-2260)', () => {
    const refused = [302, 403, 404, 429, 500].map((status) => isStreamRefusal(new Error(`youtube: the watch page returned ${status}`)))
    expect(refused).toEqual([true, true, false, true, false])
  })

  it('waits 5, 15 and 45 s before its next tries, then has no wait left, apart from the restart count', () => {
    const restarts = createRestartBudget()
    expect([restarts.refused(), restarts.refused(), restarts.refused(), restarts.refused()]).toEqual([5_000, 15_000, 45_000, undefined])
    expect(restarts.spend()).toBe(true)
  })

  it('starts the waits again after 30 s of real play, or when the viewer asks to retry', () => {
    const restarts = createRestartBudget()
    for (let tries = 0; tries < 4; tries += 1) restarts.refused()
    for (let time = 0; time <= 30; time += 0.25) restarts.progress(time)
    expect(restarts.refused()).toBe(5_000)
    for (let tries = 0; tries < 3; tries += 1) restarts.refused()
    restarts.reset()
    expect(restarts.refused()).toBe(5_000)
  })
})

describe('createStallWatch', () => {
  // one sample a second, as the player takes them
  const run = (watch: ReturnType<typeof createStallWatch>, seconds: number, at: (second: number) => { time: number, playing?: boolean }, from = 0) => {
    const fired: number[] = []
    for (let second = from; second < from + seconds; second += 1) {
      const { time, playing = true } = at(second)
      if (watch(time, playing, second * 1_000)) fired.push(second)
    }
    return fired
  }

  it('fires once a playing clock has stood still for 30 s, and again only after 30 s more', () => {
    const watch = createStallWatch()
    expect(run(watch, 20, (second) => ({ time: second }))).toEqual([])
    expect(run(watch, 70, () => ({ time: 19 }), 20)).toEqual([49, 79])
  })

  it('never fires while the clock moves, whatever it jumps by', () => {
    const watch = createStallWatch()
    expect(run(watch, 120, (second) => ({ time: second % 2 ? second * 3 : second }))).toEqual([])
  })

  it('does not count time while the video is paused, ended or inactive', () => {
    const watch = createStallWatch()
    expect(run(watch, 100, () => ({ time: 5, playing: false }))).toEqual([])
    expect(run(watch, 40, () => ({ time: 5 }), 100)).toEqual([129])
  })
})

describe('isTerminalSessionError', () => {
  it('stops the player on a sign-in request from the first media segment', () => {
    const error = new Error(PLAYBACK_REFUSED + JSON.stringify({ status: 'LOGIN_REQUIRED', manualRetry: true, final: false }))
    expect(isTerminalSessionError(error)).toBe(true)
    expect(isStreamRefusal(error)).toBe(false)
  })

  it('matches a browser in which no video can start, so that Shaka asks for no other quality', () => {
    expect(isTerminalSessionError(new Error(CANNOT_START))).toBe(true)
    expect(isTerminalSessionError(new Error(UNPLAYABLE))).toBe(false)
  })

  it('matches refused streams, closed frame/session errors, and resets', () => {
    expect(isTerminalSessionError(new Error(`${STREAM_REFUSED} (SABR stream status 2 after 3 attempts)`))).toBe(true)
    expect(isTerminalSessionError(new Error('yt-client: frame API is closed'))).toBe(true)
    expect(isTerminalSessionError(new Error('yt-client: requestSegment timed out after 20s of inactivity'))).toBe(true)
    expect(isTerminalSessionError(new Error('yt-client: engine reset'))).toBe(true)
    expect(isTerminalSessionError(new Error('youtube: unknown playback session playback:1'))).toBe(true)
    expect(isTerminalSessionError(new Error('shaka: playback session is closed'))).toBe(true)
    expect(VOD_STALLED).toBe('youtube: playback stalled')
    expect(resetsEngine(new Error(VOD_STALLED))).toBe(true)
  })

  it('does not treat recoverable segment or non-error values as terminal session errors', () => {
    expect(isTerminalSessionError(new Error('youtube: SABR stream status 2 after 3 attempts'))).toBe(false)
    expect(isTerminalSessionError(new Error('youtube: segment returned 500'))).toBe(false)
    expect(isTerminalSessionError(new Error(VOD_STALLED))).toBe(false)
    expect(isTerminalSessionError('yt-client: frame API is closed')).toBe(false)
  })
})
