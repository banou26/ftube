import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

vi.mock('@emotion/react', () => ({ css: () => '' }))
vi.mock('@emotion/react/jsx-runtime', () => ({ jsx: () => null, jsxs: () => null }))
vi.mock('@emotion/react/jsx-dev-runtime', () => ({ jsxDEV: () => null }))
vi.mock('lucide-react', () => ({ Bell: () => null }))
vi.mock('preact/compat', () => ({ createPortal: () => null }))
vi.mock('urql', () => ({
  useMutation: () => [{}, () => {}],
  useQuery: () => [{}, () => {}],
}))
vi.mock('wouter', () => ({
  Link: () => null,
  useLocation: () => ['/', () => {}],
}))
vi.mock('../../../src/components/video-card', () => ({
  watchHrefFor: (videoId: string) => `/watch?v=${videoId}`,
}))
vi.mock('../../../src/components/ui/menu', () => ({
  Menu: () => null,
  MenuItem: () => null,
}))
vi.mock('../../../src/components/ui/error-boundary', () => ({
  FAILED_LINE: 'failed',
}))
vi.mock('../../../src/components/data-failure', () => ({
  lineFor: () => 'failed',
  MenuDataFailure: () => null,
}))

import type { FrameApi } from '../../../src/frame/protocol'

import { shouldPollNotifications } from '../../../src/components/notifications-menu'

describe('notification polling focus guard', () => {
  it('skips polling while hidden or unfocused (such as macOS Safari behind a native app)', () => {
    expect(shouldPollNotifications({ hidden: false, hasFocus: () => true })).toBe(true)
    expect(shouldPollNotifications({ hidden: true, hasFocus: () => true })).toBe(false)
    expect(shouldPollNotifications({ hidden: false, hasFocus: () => false })).toBe(false)
    expect(shouldPollNotifications({ hidden: false })).toBe(true)
  })
})

describe('wrapDirectFrameApi timeouts across background suspension', () => {
  const askLine = vi.fn(async () => new Response(null))
  let wrapDirectFrameApi: typeof import('../../../src/engine/client').wrapDirectFrameApi
  let line: typeof import('../../../src/engine/line')

  beforeEach(async () => {
    vi.resetModules()
    ;({ wrapDirectFrameApi } = await import('../../../src/engine/client'))
    line = await import('../../../src/engine/line')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    askLine.mockReset().mockImplementation(async () => new Response(null))
    vi.stubGlobal('fetch', askLine)
    vi.stubGlobal('document', {
      hidden: false,
      hasFocus: () => true,
      documentElement: { dataset: {} },
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it.each(['unseenNotificationCount', 'askRefusal', 'videoTitles'] as const)('rejects a timed-out %s without calling onFatal or invalidating sibling calls', async (method) => {
    const onFatal = vi.fn()
    let resolveHome!: (value: unknown) => void
    const rawApi = {
      [method]: () => new Promise<number>(() => {}),
      home: () => new Promise((resolve) => { resolveHome = resolve }),
    } as unknown as FrameApi

    const connection = wrapDirectFrameApi(rawApi, onFatal)
    const countError = connection.api[method]('dQw4w9WgXcQ' as never).then(
      () => undefined,
      (error: unknown) => error,
    )
    await vi.advanceTimersByTimeAsync(10_000)
    const homeCall = connection.api.home()

    await vi.advanceTimersByTimeAsync(80_000)

    const error = await countError
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toMatch(/timed out/i)
    // Rejecting must not trigger runtime's `yt-client:` engine-restart loop either.
    expect((error as Error).message).not.toMatch(/^yt-client:/)
    expect(onFatal).not.toHaveBeenCalled()

    resolveHome({ items: [] })
    await expect(homeCall).resolves.toEqual({ items: [] })
  })

  it('a late interface Home timeout cannot interrupt an active engine after Return', async () => {
    const onFatal = vi.fn()
    const raw = {
      home: () => new Promise(() => {}),
      watch: async () => ({ id: 'current' }),
    } as unknown as FrameApi
    const { api } = wrapDirectFrameApi(raw, onFatal)
    const refused = expect(api.home(undefined, undefined, 'interface')).rejects.toThrow(/timed out/)
    await vi.advanceTimersByTimeAsync(90_000)
    await refused
    expect(onFatal).not.toHaveBeenCalled()
    await expect(api.watch('current')).resolves.toEqual({ id: 'current' })
    const normal = expect(api.home()).rejects.toThrow(/timed out/)
    await vi.advanceTimersByTimeAsync(90_000)
    await normal
    expect(onFatal).toHaveBeenCalledOnce()
  })

  it('grants one grace re-arm when a call timeout lands right after an App Nap clock jump or unfocused state', async () => {
    const onFatal = vi.fn()
    let resolveWatch!: (value: unknown) => void
    const rawApi = {
      watch: () => new Promise((resolve) => { resolveWatch = resolve }),
    } as unknown as FrameApi

    const connection = wrapDirectFrameApi(rawApi, onFatal)
    const watchCall = connection.api.watch('dQw4w9WgXcQ')

    // Simulate OS suspension jumping wall clock well past the 90s arm deadline right as timer fires.
    vi.setSystemTime(Date.now() + 200_000)
    await vi.advanceTimersByTimeAsync(90_000)
    expect(onFatal).not.toHaveBeenCalled()

    resolveWatch({ id: 'dQw4w9WgXcQ' })
    await expect(watchCall).resolves.toEqual({ id: 'dQw4w9WgXcQ' })

    // If a call stays hung after its grace window while focused and without another jump, it fails cleanly.
    const stuckCall = connection.api.watch('stuck')
    const rejected = expect(stuckCall).rejects.toThrow(/timed out/)
    await vi.advanceTimersByTimeAsync(90_000)
    await rejected
    expect(onFatal).toHaveBeenCalledTimes(1)
  })

  it('does not extend requestSegment timeouts past Shaka 30s deadline merely because the tab is unfocused', async () => {
    vi.stubGlobal('document', {
      hidden: false,
      hasFocus: () => false,
      documentElement: { dataset: {} },
    })
    const onFatal = vi.fn()
    const rawApi = {
      requestSegment: () => new Promise(() => {}),
    } as unknown as FrameApi

    const connection = wrapDirectFrameApi(rawApi, onFatal)
    const call = connection.api.requestSegment({
      requestId: 'seg-1',
      sessionId: 'sess-1',
      generation: 1,
      track: 'video',
      kind: 'media',
      formatKey: '398:',
      startTimeMs: 0,
      snapshot: { playerTimeMs: 0, bufferedRanges: [], paused: false } as never,
    })
    const rejected = expect(call).rejects.toThrow(/requestSegment timed out/)
    await vi.advanceTimersByTimeAsync(20_000)
    await rejected
    expect(onFatal).toHaveBeenCalledTimes(1)
  })

  it('closes a late player without closing the engine that is still saving a file', async () => {
    const onFatal = vi.fn()
    const opened = Promise.withResolvers<{ id: string }>()
    const closePlayback = vi.fn(async () => {})
    const { api } = wrapDirectFrameApi({
      openPlayback: () => opened.promise, closePlayback,
      startDownload: async () => ({ downloadId: 'file' }),
      pollDownload: async () => ({ done: true, loadedBytes: 42 }),
    } as unknown as FrameApi, onFatal)
    await api.startDownload({ videoId: 'a', mode: 'audio', audioKey: 'opus' })
    const failed = expect(api.openPlayback('b')).rejects.toThrow('openPlayback timed out')
    await vi.advanceTimersByTimeAsync(90_000)
    await failed
    expect(onFatal).not.toHaveBeenCalled()
    opened.resolve({ id: 'late' })
    await vi.advanceTimersByTimeAsync(0)
    expect(closePlayback).toHaveBeenCalledExactlyOnceWith('late')
    await expect(api.pollDownload('file')).resolves.toMatchObject({ done: true, loadedBytes: 42 })
  })

  it.each(['formats', 'starting', 'polling', 'writing'] as const)('a stalled player leaves a download alone while %s', async phase => {
    const onFatal = vi.fn()
    const resume = Promise.withResolvers<void>()
    const cancelSegment = vi.fn(async () => {})
    const raw = {
      requestSegment: () => new Promise(() => {}),
      cancelSegment,
      downloadFormats: async () => { await resume.promise; return { videoId: 'file' } },
      startDownload: async () => {
        if (phase === 'starting') await resume.promise
        return { downloadId: 'file' }
      },
      pollDownload: async () => { await resume.promise; return { done: true, loadedBytes: 42 } },
    } as unknown as FrameApi
    const { api } = wrapDirectFrameApi(raw, onFatal)
    const segment = { sessionId: 'playing', requestId: 'piece' } as Parameters<FrameApi['requestSegment']>[0]
    const failed = expect(api.requestSegment(segment)).rejects.toThrow(/requestSegment timed out/)
    await vi.advanceTimersByTimeAsync(19_000)
    const save = async () => {
      if (phase === 'formats') await api.downloadFormats('file')
      const { downloadId } = await api.startDownload({ videoId: 'file', mode: 'audio', audioKey: 'audio' })
      if (phase === 'writing') await resume.promise
      return api.pollDownload(downloadId)
    }
    const saved = save().catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(1_000)
    await failed
    resume.resolve()
    expect(await saved).toMatchObject({ done: true, loadedBytes: 42 })
    expect(onFatal).not.toHaveBeenCalled()
    expect(cancelSegment).toHaveBeenCalledWith('playing', 'piece', true)

    // Once the last transfer ends a stalled player can replace the engine again.
    const alone = expect(api.requestSegment(segment)).rejects.toThrow(/requestSegment timed out/)
    await vi.advanceTimersByTimeAsync(20_000)
    await alone
    expect(onFatal).toHaveBeenCalledOnce()
  })

  it.each(['cancel', 'failure'])('tracks concurrent downloads through a final poll and a separate %s', async outcome => {
    const onFatal = vi.fn()
    const raw = {
      requestSegment: () => new Promise(() => {}),
      cancelSegment: async () => {},
      startDownload: async ({ videoId }: { videoId: string }) => ({ downloadId: videoId }),
      pollDownload: async (id: string) => {
        if (id === 'b' && outcome === 'failure') throw new Error('Download failed')
        return { done: id === 'a' }
      },
      cancelDownload: async () => {},
    } as unknown as FrameApi
    const { api } = wrapDirectFrameApi(raw, onFatal)
    for (const videoId of ['a', 'b']) await api.startDownload({ videoId, mode: 'audio', audioKey: 'audio' })
    await api.pollDownload('a')
    if (outcome === 'cancel') await api.pollDownload('b')
    const stall = async () => {
      const error = expect(api.requestSegment({} as never)).rejects.toThrow(/requestSegment timed out/)
      await vi.advanceTimersByTimeAsync(20_000)
      await error
    }
    await stall()
    expect(onFatal).not.toHaveBeenCalled()
    if (outcome === 'cancel') await api.cancelDownload('b')
    else await expect(api.pollDownload('b')).rejects.toThrow('Download failed')
    await stall()
    expect(onFatal).toHaveBeenCalledOnce()
  })

  it('leaves the engine as it is over a line that is gone: a piece goes back to the player, and the rest waits on', async () => {
    const onFatal = vi.fn()
    const rawApi = { requestSegment: () => new Promise(() => {}), watch: () => new Promise(() => {}) } as unknown as FrameApi
    const { api } = wrapDirectFrameApi(rawApi, onFatal)
    askLine.mockImplementation(async () => { throw new TypeError('Failed to fetch') })
    const settled = vi.fn()
    const watch = api.watch('dQw4w9WgXcQ')
    watch.catch(settled)
    const piece = expect(api.requestSegment({} as Parameters<FrameApi['requestSegment']>[0])).rejects.toThrow('nothing came over the line')
    await vi.advanceTimersByTimeAsync(20_000)
    await piece
    await vi.advanceTimersByTimeAsync(300_000)
    expect(settled).not.toHaveBeenCalled()
    expect(onFatal).not.toHaveBeenCalled()

    askLine.mockImplementation(async () => new Response(null))
    await vi.advanceTimersByTimeAsync(90_000)
    await expect(watch).rejects.toThrow('timed out after 90s')
    expect(onFatal).toHaveBeenCalledOnce()
  })

  it('gives a video twice the time where the page came over a slow line', async () => {
    const { noteStart } = await import('../../../src/engine/slow-start')
    noteStart(4_000)
    const onFatal = vi.fn()
    const { api } = wrapDirectFrameApi({ openPlayback: () => new Promise(() => {}) } as unknown as FrameApi, onFatal)
    const fails = expect(api.openPlayback('dQw4w9WgXcQ', 360)).rejects.toThrow('timed out after 180s')
    await vi.advanceTimersByTimeAsync(179_000)
    expect(onFatal).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1_000)
    await fails
  })

  it('goes on where the engine says something while the line is asked, and takes the bytes of a piece for its answer', async () => {
    const onFatal = vi.fn()
    let tell!: (phase: string) => void
    const rawApi = { requestSegment: (_request: unknown, progress: typeof tell) => { tell = progress; return new Promise(() => {}) } } as unknown as FrameApi
    const { api } = wrapDirectFrameApi(rawApi, onFatal)
    let lineSpeaks!: () => void
    askLine.mockImplementation(() => new Promise((resolve) => { lineSpeaks = () => resolve(new Response(null)) }))
    const settled = vi.fn()
    api.requestSegment({ sessionId: 'watch' } as Parameters<FrameApi['requestSegment']>[0]).then(settled, settled)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(askLine).toHaveBeenCalledOnce()
    tell('headers')
    expect(line.fknBrings('watch')).toBe(false)
    tell('body')
    expect(line.fknBrings('watch')).toBe(true)
    lineSpeaks()
    await vi.advanceTimersByTimeAsync(19_000)
    expect(settled).not.toHaveBeenCalled()
    expect(onFatal).not.toHaveBeenCalled()
    void line.throughFkn(new Promise(() => {}))
    await vi.advanceTimersByTimeAsync(10_001)
    expect(line.fknIsSilent()).toBe(true)
    tell('body')
    askLine.mockClear()
    expect(await line.lineAnswers()).toBe(true)
    expect(askLine).not.toHaveBeenCalled()
    // FKN's servers answer as well then, and are still asked for something
    expect(line.fknIsSilent()).toBe(false)
    await vi.advanceTimersByTimeAsync(10_001)
    expect(line.fknIsSilent()).toBe(true)
  })

  it('fails what a video needs as soon as it is known that none can start, and closes what still opens', async () => {
    const onFatal = vi.fn()
    let opens!: (session: { id: string }) => void
    const closePlayback = vi.fn(async () => {})
    const rawApi = {
      openPlayback: () => new Promise((resolve) => { opens = resolve }),
      requestSegment: () => new Promise(() => {}),
      closePlayback,
      watch: async () => ({ id: 'dQw4w9WgXcQ' }),
    } as unknown as FrameApi
    const canStart = () => new Promise<void>((_, reject) => { setTimeout(() => reject(new Error('This video can\'t start in this browser')), 3_000) })

    const { api } = wrapDirectFrameApi(rawApi, onFatal, canStart)
    const failures = Promise.all([
      expect(api.openPlayback('dQw4w9WgXcQ')).rejects.toThrow('can\'t start'),
      expect(api.requestSegment({} as Parameters<FrameApi['requestSegment']>[0])).rejects.toThrow('can\'t start'),
      expect(api.watch('dQw4w9WgXcQ')).resolves.toEqual({ id: 'dQw4w9WgXcQ' }),
    ])
    await vi.advanceTimersByTimeAsync(3_000)
    await failures
    expect(closePlayback).not.toHaveBeenCalled()
    opens({ id: 'playback:1' })
    await vi.advanceTimersByTimeAsync(0)
    expect(closePlayback).toHaveBeenCalledExactlyOnceWith('playback:1')
    expect(onFatal).not.toHaveBeenCalled()
  })
})
