import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { CANNOT_START } from '../../../src/frame/protocol'

const start = vi.hoisted(() => ({ slow: false }))
vi.mock('../../../src/engine/slow-start', () => ({ startedSlowly: () => start.slow }))

const BROKER_URL = 'https://fkn.app/api'

type Line = 'answers' | 'refused' | 'silent'

describe('waiting for FKN\'s page', () => {
  const reload = vi.fn()
  const asked = vi.fn((url: string) => { void url })
  let line: { broker: Line, own: Line }
  let watchBroker: typeof import('../../../src/engine/broker-watch').watchBroker
  let lineAnswers: typeof import('../../../src/engine/line').lineAnswers

  beforeEach(async () => {
    vi.resetModules()
    ;({ watchBroker } = await import('../../../src/engine/broker-watch'))
    ;({ lineAnswers } = await import('../../../src/engine/line'))
    vi.useFakeTimers()
    start.slow = false
    line = { broker: 'answers', own: 'answers' }
    reload.mockReset()
    asked.mockClear()
    vi.stubGlobal('window', new EventTarget())
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      const over = new AbortController()
      setTimeout(() => over.abort(new DOMException('too late', 'TimeoutError')), ms)
      return over.signal
    })
    vi.stubGlobal('fetch', (url: string, { signal }: RequestInit) => {
      asked(url)
      const answer = url === BROKER_URL ? line.broker : line.own
      if (answer === 'answers') return Promise.resolve(new Response(null))
      if (answer === 'refused') return Promise.reject(new TypeError('Failed to fetch'))
      return new Promise((_, reject) => { signal?.addEventListener('abort', () => reject(signal.reason)) })
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  const contentWindow = { location: { replace: reload } }
  const speak = (from: { origin?: string, source?: object } = {}) =>
    window.dispatchEvent(Object.assign(new Event('message'), { origin: 'https://fkn.app', source: contentWindow, ...from }))
  const watch = () => {
    const frame = Object.assign(new EventTarget(), { src: BROKER_URL, contentWindow })
    return { comes: watchBroker(frame as unknown as HTMLIFrameElement), load: () => frame.dispatchEvent(new Event('load')) }
  }
  // the second in which it ends, and how
  const ending = async (wait: Promise<void>, seconds = 60) => {
    const from = Date.now()
    let end: string | undefined
    wait.then(() => { end = `goes on after ${(Date.now() - from) / 1_000} s` }, (error: Error) => { end = `${error.message} after ${(Date.now() - from) / 1_000} s` })
    for (let tick = 0; tick < seconds * 10 && !end; tick += 1) await vi.advanceTimersByTimeAsync(100)
    return end
  }

  it('ends with its first word, and asks nothing where that comes soon', async () => {
    const { comes, load } = watch()
    load()
    setTimeout(() => speak({ origin: 'https://www.youtube.com' }), 1_000)
    // another frame of FKN's
    setTimeout(() => speak({ source: {} }), 1_500)
    setTimeout(speak, 2_000)
    expect(await ending(comes())).toBe('goes on after 2 s')
    await vi.advanceTimersByTimeAsync(60_000)
    await comes()
    expect(asked).not.toHaveBeenCalled()
  })

  it('fails after 3 s where the browser refuses it and FTube\'s own address answers', async () => {
    line.broker = 'refused'
    expect(await ending(watch().comes())).toBe(`${CANNOT_START} after 3 s`)
  })

  it('knows nothing while the line is gone, and loads the page anew as soon as that is back', async () => {
    reload.mockImplementation(() => setTimeout(speak, 2_000))
    // a request that was lost in a silent line is over after 10 s
    for (const [gone, end] of [['refused', 48], ['silent', 54]] as const) {
      reload.mockClear()
      line = { broker: gone, own: gone }
      const { comes, load } = watch()
      // Chromium loads its own page of an error, and @fkn/lib FKN's again
      for (const at of [0, 5_100, 10_200, 15_300]) setTimeout(load, at)
      setTimeout(() => { line = { broker: 'answers', own: 'answers' } }, 45_500)
      expect(await ending(comes())).toBe(`goes on after ${end} s`)
      expect(reload).toHaveBeenCalledExactlyOnceWith(BROKER_URL)
    }
  })

  it('counts anew after a line that was gone for a while', async () => {
    reload.mockImplementation(() => setTimeout(speak, 2_000))
    setTimeout(() => { line = { broker: 'refused', own: 'refused' } }, 10_000)
    // as the player asks while it waits
    setTimeout(() => void lineAnswers(), 12_000)
    setTimeout(() => { line = { broker: 'answers', own: 'answers' } }, 27_000)
    expect(await ending(watch().comes())).toBe('goes on after 32 s')
  })

  it('fails after 30 s without a word, unless the page began over a slow line', async () => {
    expect(await ending(watch().comes())).toBe(`${CANNOT_START} after 30 s`)
    line.broker = 'silent'
    expect(await ending(watch().comes())).toBe(`${CANNOT_START} after 30 s`)
    start.slow = true
    expect(await ending(watch().comes())).toBe('goes on after 30 s')
  })

  it('fails once it loaded twice and said nothing, also where nobody waited yet', async () => {
    const { comes, load } = watch()
    const end = ending(comes())
    load()
    setTimeout(load, 5_500)
    expect(await end).toBe(`${CANNOT_START} after 10.5 s`)

    const unasked = watch()
    unasked.load()
    await vi.advanceTimersByTimeAsync(5_500)
    unasked.load()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(await ending(unasked.comes())).toBe(`${CANNOT_START} after 0 s`)
  })

  it('loads it anew when asked again, and goes on once it speaks', async () => {
    line.broker = 'refused'
    const { comes, load } = watch()
    // as Chromium does for a page that is kept away
    load()
    await ending(comes())
    expect(reload).not.toHaveBeenCalled()
    expect(await ending(comes())).toBe(`${CANNOT_START} after 0 s`)
    expect(reload).toHaveBeenCalledExactlyOnceWith(BROKER_URL)
    line.broker = 'answers'
    setTimeout(speak, 4_000)
    expect(await ending(comes())).toBe('goes on after 4 s')
    expect(reload).toHaveBeenCalledTimes(2)
    await comes()
    expect(reload).toHaveBeenCalledTimes(2)
  })
})
