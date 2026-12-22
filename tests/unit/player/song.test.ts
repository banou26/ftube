import type { Result } from '@banou/magni'

import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

const MOCKED = ['../../../src/engine/platform', '../../../src/player/fullscreen', '@banou/ponyfill/fullscreen', '@fkn/lib/packages', '@banou/magni']

const track = () => ({ readyState: 'live', stop() { this.readyState = 'ended' } })
/** A video whose sound and picture can be captured. Playing it again captures them into the same stream, as Chrome does. */
const playing = () => {
  const tracks = [track(), track()]
  const stream = Object.assign(new EventTarget(), { getTracks: () => tracks, getVideoTracks: () => [tracks[0]!] })
  return {
    video: { paused: false, captureStream: () => stream } as unknown as HTMLVideoElement,
    replay: () => {
      tracks.push(track())
      stream.dispatchEvent(new Event('addtrack'))
    },
    live: () => tracks.filter(({ readyState }) => readyState === 'live').length,
  }
}

/** `identifySong` over a Magni that is not added yet and then answers `result`, and what happened in order. */
const ask = async (result: Result | Error, { fullscreen = false, aborted = false, video = playing().video } = {}) => {
  const order: string[] = []
  vi.resetModules()
  vi.stubGlobal('document', {})
  vi.doMock(MOCKED[0]!, () => ({ waitForBroker: async () => { order.push('broker') } }))
  vi.doMock(MOCKED[1]!, () => ({ getFullscreenElement: () => fullscreen ? {} : null }))
  vi.doMock(MOCKED[2]!, () => ({ exitFullscreen: async () => { order.push('leaves full screen') } }))
  vi.doMock(MOCKED[3]!, () => ({ connect: vi.fn(), install: async (uri: string) => { order.push(`asks to add ${uri}`) } }))
  vi.doMock(MOCKED[4]!, () => ({
    identify: async (_video: unknown, options: { uri: string, provider?: string, packages: { install: (uri: string) => Promise<unknown> } }) => {
      order.push(`listens for ${options.provider ?? 'shazam'}`)
      await options.packages.install(options.uri)
      if (result instanceof Error) throw result
      return result
    },
  }))
  const { identifySong } = await import('../../../src/player/song')
  const answer = await identifySong(video, aborted ? AbortSignal.abort() : new AbortController().signal, () => {})
  return { answer, order }
}

describe('naming the song in a video', () => {
  afterEach(() => {
    for (const path of MOCKED) vi.doUnmock(path)
    vi.unstubAllGlobals()
  })

  it('asks Shazam through Magni, and leaves full screen for FKN to ask about adding it', async () => {
    const track = { provider: 'shazam', title: 'Never Gonna Give You Up', artist: 'Rick Astley', url: 'https://www.shazam.com/track/1' } as const
    expect(await ask({ status: 'match', track }, { fullscreen: true })).toEqual({
      answer: track,
      order: ['broker', 'listens for shazam', 'leaves full screen', 'asks to add https:magni.fkn.app'],
    })
    expect((await ask({ status: 'match', track })).order).not.toContain('leaves full screen')
  })

  it('tells a miss, silence, a failure and a no apart', async () => {
    expect((await ask({ status: 'no-match', provider: 'shazam' })).answer).toBe('none')
    expect((await ask({ status: 'error', reason: 'no-audio' })).answer).toBe('silent')
    expect((await ask({ status: 'error', reason: 'timeout' })).answer).toBe('failed')
    expect((await ask({ status: 'cancelled' })).answer).toBe('cancelled')
    expect((await ask(new Error('offline'))).answer).toBe('failed')
    expect((await ask(new Error('offline'), { aborted: true })).answer).toBe('cancelled')
  })

  it('says so for a paused video, and stops every track it captured, also those of a replay', async () => {
    const { video, replay, live } = playing()
    expect((await ask({ status: 'no-match', provider: 'shazam' }, { video })).answer).toBe('none')
    expect(live()).toBe(0)
    replay()
    expect(live()).toBe(0)
    expect(await ask({ status: 'no-match', provider: 'shazam' }, { video: { paused: true } as HTMLVideoElement })).toEqual({ answer: 'paused', order: [] })
    const refused = { paused: false, captureStream: () => { throw new Error('NotSupportedError') } } as unknown as HTMLVideoElement
    expect((await ask({ status: 'cancelled' }, { video: refused })).answer).toBe('failed')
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
