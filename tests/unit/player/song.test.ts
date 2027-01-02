import type { Result } from '@banou/magni'

import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

const MOCKED = ['../../../src/engine/platform', '@banou/magni', '../../../src/player/video-pool']

const playing = () => Object.assign(new EventTarget(), { paused: false, ended: false })

/** `identifySong` over a Magni that answers `result`, or an FKN that never loads, and what was asked in order. */
const ask = async (
  result: Result | Error, video = playing() as HTMLVideoElement, signal = new AbortController().signal, onPhase = () => {},
) => {
  const order: unknown[] = []
  vi.resetModules()
  vi.doMock(MOCKED[0]!, () => ({
    waitForBroker: async () => {
      if (result instanceof Error) throw result
      order.push('broker')
    },
  }))
  vi.doMock(MOCKED[1]!, () => ({
    identify: async (...asked: unknown[]) => {
      order.push(asked)
      return result
    },
  }))
  vi.doMock(MOCKED[2]!, () => ({
    keepForOneVideo: (element: HTMLVideoElement) => { order.push(['retire', element]) },
  }))
  const { identifySong } = await import('../../../src/player/song')
  return { answer: await identifySong(video, signal, onPhase), order }
}

describe('naming the song in a video', () => {
  afterEach(() => {
    for (const path of MOCKED) vi.doUnmock(path)
    vi.unstubAllGlobals()
  })

  it('asks Shazam alone, through the Magni that people added, once FKN is there', async () => {
    const track = { provider: 'shazam', title: 'Never Gonna Give You Up', artist: 'Rick Astley', url: 'https://www.shazam.com/track/1' } as const
    const [video, signal, onPhase] = [playing() as HTMLVideoElement, new AbortController().signal, () => {}]
    expect(await ask({ status: 'match', track }, video, signal, onPhase)).toEqual({
      answer: track,
      order: ['broker', ['retire', video], [video, { uri: 'https:magni.fkn.app', signal, onPhase }]],
    })
  })

  it('tells a miss, silence, a failure and a no apart', async () => {
    expect((await ask({ status: 'no-match', provider: 'shazam' })).answer).toBe('none')
    expect((await ask({ status: 'error', reason: 'no-audio' })).answer).toBe('silent')
    expect((await ask({ status: 'error', reason: 'timeout' })).answer).toBe('failed')
    expect((await ask({ status: 'cancelled' })).answer).toBe('cancelled')
    expect((await ask(new Error('offline'))).answer).toBe('failed')
    expect((await ask(new Error('offline'), undefined, AbortSignal.abort())).answer).toBe('cancelled')
  })

  it('checks cancellation before loading anything', async () => {
    expect(await ask({ status: 'no-match', provider: 'shazam' }, undefined, AbortSignal.abort()))
      .toEqual({ answer: 'cancelled', order: [] })
  })

  it.each([
    ['cancel', 'broker'],
    ['pause', 'broker'],
    ['end', 'broker'],
    ['pause and resume', 'broker'],
    ['end and replay', 'broker'],
    ['cancel', 'client'],
    ['pause and resume', 'client'],
    ['end and replay', 'client'],
  ])('does not start a scan after %s during %s startup', async (action, stage) => {
    vi.resetModules()
    const controller = new AbortController()
    const video = playing()
    const started = Promise.withResolvers<void>()
    const ready = Promise.withResolvers<void>()
    const identify = vi.fn(async () => ({ status: 'no-match', provider: 'shazam' }))
    const keepForOneVideo = vi.fn()
    const wait = (step: string) => {
      if (step !== stage) return
      started.resolve()
      return ready.promise
    }
    vi.doMock(MOCKED[0]!, () => ({ waitForBroker: () => wait('broker') }))
    vi.doMock(MOCKED[1]!, async () => {
      await wait('client')
      return { identify }
    })
    vi.doMock(MOCKED[2]!, () => ({ keepForOneVideo }))
    const { identifySong } = await import('../../../src/player/song')
    const answer = identifySong(video as HTMLVideoElement, controller.signal, vi.fn())
    await started.promise
    if (action === 'cancel') controller.abort()
    else if (action === 'pause') video.paused = true
    else if (action === 'end') video.ended = true
    else {
      video.paused = true
      video.ended = action === 'end and replay'
      video.dispatchEvent(new Event(video.ended ? 'ended' : 'pause'))
      video.paused = video.ended = false
      video.dispatchEvent(new Event('play'))
    }
    if (!video.paused && !video.ended) {
      const stillWaiting = new Promise<string>(resolve => setTimeout(() => resolve('waiting'), 0))
      const result = await Promise.race([answer, stillWaiting])
      ready.resolve()
      expect(result).toBe('cancelled')
    } else ready.resolve()
    expect(await answer).toBe(video.paused || video.ended ? 'paused' : 'cancelled')
    expect(keepForOneVideo).not.toHaveBeenCalled()
    expect(identify).not.toHaveBeenCalled()
  })

  it('says so for a paused video, and asks nobody', async () => {
    expect(await ask({ status: 'no-match', provider: 'shazam' }, { paused: true } as HTMLVideoElement)).toEqual({ answer: 'paused', order: [] })
  })

  it('is offered only where listening leaves the video audible', async () => {
    const { canListen } = await import('../../../src/player/song')
    const browser = (methods: string[], recorder = true) => {
      vi.stubGlobal('HTMLMediaElement', Object.assign(function () {}, { prototype: Object.fromEntries(methods.map(name => [name, () => {}])) }))
      vi.stubGlobal('MediaRecorder', recorder ? function () {} : undefined)
      return canListen()
    }
    expect(browser(['captureStream'])).toBe(true)
    expect(browser(['captureStream', 'mozCaptureStream'])).toBe(true)
    expect(browser(['mozCaptureStream'])).toBe(false)
    expect(browser([])).toBe(false)
    expect(browser(['captureStream'], false)).toBe(false)
  })
})
