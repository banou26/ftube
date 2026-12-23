import type { SourceWatchMeta } from '../../../src/sources/types'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { readAbout } from '../../../src/offline/files'
import { keptWatch } from '../../../src/offline/source'
import { keptVideos } from '../../../src/offline/store'

vi.mock('../../../src/offline/files', () => ({ readAbout: vi.fn() }))

const page = (title: string, more = {}) => ({ id: 'a', title, ...more }) as SourceWatchMeta
const stored = page('Stored')
const standIn = { ...stored, isStored: true }

beforeEach(() => {
  vi.stubGlobal('navigator', { onLine: true })
  vi.spyOn(keptVideos, 'find').mockImplementation(id => id === 'a' ? { id, title: 'A', bytes: 1, keptAt: 1 } : undefined)
  vi.mocked(readAbout).mockResolvedValue({ watch: stored } as never)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.mocked(readAbout).mockReset()
})

describe('the page of a kept video', () => {
  it('is YouTube\'s while it answers, and the one stored with the video when it fails, has no such video or takes too long', async () => {
    const watch = vi.fn()
    const read = () => keptWatch(watch, 5)('a', 'params')
    watch.mockResolvedValueOnce(page('YouTube\'s'))
    expect(await read()).toEqual(page('YouTube\'s'))
    expect(watch).toHaveBeenLastCalledWith('a', 'params')
    watch.mockRejectedValueOnce(new Error('no answer'))
    expect(await read()).toEqual(standIn)
    watch.mockResolvedValueOnce(page('Gone', { unavailableText: 'Video unavailable' }))
    expect(await read()).toEqual(standIn)
    watch.mockResolvedValueOnce(undefined)
    expect(await read()).toEqual(standIn)
    watch.mockReturnValueOnce(new Promise(() => {}))
    expect(await read()).toEqual(standIn)
  })

  it('is the stored one at once without a connection, with no word to YouTube', async () => {
    vi.stubGlobal('navigator', { onLine: false })
    const watch = vi.fn()
    expect(await keptWatch(watch)('a')).toEqual(standIn)
    expect(watch).not.toHaveBeenCalled()
  })

  it('is YouTube\'s alone for a video that is not kept, or was kept without its page', async () => {
    const watch = vi.fn(async (id: string) => page(`YouTube's ${id}`))
    expect(await keptWatch(watch, 0)('b')).toMatchObject({ title: 'YouTube\'s b' })
    expect(readAbout).not.toHaveBeenCalled()
    vi.mocked(readAbout).mockResolvedValue({} as never)
    watch.mockRejectedValueOnce(new Error('no answer'))
    await expect(keptWatch(watch, 0)('a')).rejects.toThrow('no answer')
  })
})
