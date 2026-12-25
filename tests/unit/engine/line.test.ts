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
