import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'

beforeEach(() => { vi.resetModules() })
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('knows of a line that is gone from the browser, from an error, and from an answer that does not come in time', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const { lineAnswers } = await import('../../../src/engine/line')
  const ask = vi.fn(async (_url: string, _init: RequestInit) => new Response(null, { status: 500 }))
  vi.stubGlobal('fetch', ask)
  vi.stubGlobal('navigator', { onLine: true })
  expect(await lineAnswers()).toBe(true)
  expect(ask).toHaveBeenCalledWith('/', expect.objectContaining({ method: 'HEAD', cache: 'no-store' }))

  vi.setSystemTime(Date.now() + 1_000)
  ask.mockRejectedValueOnce(new TypeError('Failed to fetch'))
  expect(await lineAnswers()).toBe(false)

  ask.mockImplementationOnce((_url, { signal }) => new Promise((_, reject) => { signal!.addEventListener('abort', () => reject(signal!.reason)) }))
  expect(await lineAnswers(20)).toBe(false)

  ask.mockClear()
  vi.stubGlobal('navigator', { onLine: false })
  expect(await lineAnswers()).toBe(false)
  expect(ask).not.toHaveBeenCalled()
})

it('was gone for 30 s after a no, and is so no longer once something comes over it, which on a full line is answer enough', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const later = (ms: number) => vi.setSystemTime(Date.now() + ms)
  const { lineAnswers, lineIsGone, lineIsToBlame, lineWasGone, noteLine } = await import('../../../src/engine/line')
  const ask = vi.fn(async (): Promise<Response> => new Response(null))
  vi.stubGlobal('fetch', ask)
  expect(await lineIsToBlame()).toBe(false)
  later(5_000)
  ask.mockRejectedValue(new TypeError('Failed to fetch'))
  expect(await lineIsToBlame()).toBe(true)
  expect([lineWasGone(), lineIsGone()]).toEqual([true, true])
  ask.mockClear()
  later(29_000)
  noteLine()
  expect([lineWasGone(), lineIsGone()]).toEqual([true, false])
  expect(await lineIsToBlame()).toBe(true)
  expect(ask).not.toHaveBeenCalled()
  later(1_000)
  expect([lineWasGone(), lineIsGone()]).toEqual([false, false])

  ask.mockImplementationOnce(async () => {
    noteLine()
    throw new DOMException('too late', 'TimeoutError')
  })
  expect(await lineAnswers()).toBe(true)
})

it('counts as gone for a moment after the browser says that it is back', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const browser = new EventTarget()
  vi.stubGlobal('addEventListener', browser.addEventListener.bind(browser))
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')))
  const { lineAnswers, lineWasGone, noteLine } = await import('../../../src/engine/line')
  noteLine()
  expect(await lineAnswers()).toBe(true)
  expect(lineWasGone()).toBe(false)
  vi.setSystemTime(Date.now() + 500)
  browser.dispatchEvent(new Event('online'))
  expect(lineWasGone()).toBe(true)
  // what came before that says nothing of it
  expect(await lineAnswers()).toBe(false)
})

it('has a file asked for again until it comes, after an error and after silence, and fails for one that it did not lose', async () => {
  vi.useFakeTimers()
  const { bringFile } = await import('../../../src/engine/line')
  let line: 'gone' | 'silent' | 'fine' = 'gone'
  const asked: string[] = []
  vi.stubGlobal('fetch', async (url: string, { signal }: RequestInit) => {
    if (url !== '/') asked.push(url)
    if (line === 'silent' && url !== '/') await new Promise((_, reject) => { signal!.addEventListener('abort', () => reject(signal!.reason)) })
    if (line !== 'fine') throw new TypeError('Failed to fetch')
    return new Response('code', { status: url === '/missing.js' ? 404 : 200 })
  })
  const brought = vi.fn()
  const comes = bringFile('/worker.js').then(brought)
  await vi.advanceTimersByTimeAsync(5_000)
  expect(asked.length).toBeGreaterThan(3)

  line = 'silent'
  await vi.advanceTimersByTimeAsync(1_000)
  const before = asked.length
  await vi.advanceTimersByTimeAsync(3_000)
  expect(asked).toHaveLength(before)
  await vi.advanceTimersByTimeAsync(10_000)
  expect(asked.length).toBeGreaterThan(before)
  expect(brought).not.toHaveBeenCalled()

  line = 'fine'
  await vi.advanceTimersByTimeAsync(7_000)
  await comes
  expect(brought).toHaveBeenCalledTimes(1)

  await vi.advanceTimersByTimeAsync(40_000)
  await expect(bringFile('/missing.js')).rejects.toThrow('/missing.js was answered with 404')
})

it('leaves a file alone that comes late over a line that answers', async () => {
  vi.useFakeTimers()
  const { bringFile } = await import('../../../src/engine/line')
  const asked: string[] = []
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url)
    if (url !== '/') await new Promise((resolve) => { setTimeout(resolve, 28_000) })
    return new Response('code')
  })
  const comes = bringFile('/worker.js')
  await vi.advanceTimersByTimeAsync(28_000)
  await comes
  expect(asked.filter(url => url === '/worker.js')).toHaveLength(1)
})

it('knows that FKN\'s servers are silent once they were asked for 10 s and answered nothing since, by whatever a site says', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const later = (ms: number) => vi.setSystemTime(Date.now() + ms)
  const { fknIsSilent, throughFkn } = await import('../../../src/engine/line')
  later(60_000)
  expect(fknIsSilent()).toBe(false)
  await expect(throughFkn(Promise.reject(new Error('no route')))).rejects.toThrow('no route')
  expect(fknIsSilent()).toBe(false)
  later(8_000)
  await expect(throughFkn(Promise.reject(new Error('no route')))).rejects.toThrow('no route')
  later(2_001)
  expect(fknIsSilent()).toBe(true)
  expect(await throughFkn(Promise.resolve({ status: 403 }))).toEqual({ status: 403 })
  expect(fknIsSilent()).toBe(false)
  later(60_000)
  expect(fknIsSilent()).toBe(false)
  void throughFkn(new Promise(() => {}))
  later(10_001)
  expect(fknIsSilent()).toBe(true)
})
