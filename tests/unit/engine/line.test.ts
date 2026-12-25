import { afterEach, expect, it, vi } from 'vite-plus/test'

import { lineAnswers } from '../../../src/engine/line'

afterEach(() => { vi.unstubAllGlobals() })

it('knows of a line that is gone from the browser, from an error, and from an answer that does not come in time', async () => {
  const ask = vi.fn(async (_url: string, _init: RequestInit) => new Response(null, { status: 500 }))
  vi.stubGlobal('fetch', ask)
  vi.stubGlobal('navigator', { onLine: true })
  expect(await lineAnswers()).toBe(true)
  expect(ask).toHaveBeenCalledWith('/', expect.objectContaining({ method: 'HEAD', cache: 'no-store' }))

  ask.mockRejectedValueOnce(new TypeError('Failed to fetch'))
  expect(await lineAnswers()).toBe(false)

  ask.mockImplementationOnce((_url, { signal }) => new Promise((_, reject) => { signal!.addEventListener('abort', () => reject(signal!.reason)) }))
  expect(await lineAnswers(20)).toBe(false)

  ask.mockClear()
  vi.stubGlobal('navigator', { onLine: false })
  expect(await lineAnswers()).toBe(false)
  expect(ask).not.toHaveBeenCalled()
})
