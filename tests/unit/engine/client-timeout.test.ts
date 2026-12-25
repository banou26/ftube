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
import { wrapDirectFrameApi } from '../../../src/engine/client'

describe('notification polling focus guard', () => {
  it('skips polling while hidden or unfocused (such as macOS Safari behind a native app)', () => {
    expect(shouldPollNotifications({ hidden: false, hasFocus: () => true })).toBe(true)
    expect(shouldPollNotifications({ hidden: true, hasFocus: () => true })).toBe(false)
    expect(shouldPollNotifications({ hidden: false, hasFocus: () => false })).toBe(false)
    expect(shouldPollNotifications({ hidden: false })).toBe(true)
  })
})

describe('wrapDirectFrameApi timeouts across background suspension', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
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

  it('fails what a video needs as soon as it is known that none can start, and closes what still opens', async () => {
    const onFatal = vi.fn()
    let opens!: (session: { id: string }) => void
    const rawApi = {
      openPlayback: () => new Promise((resolve) => { opens = resolve }),
      requestSegment: () => new Promise(() => {}),
      closePlayback: vi.fn(async () => {}),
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
    expect(rawApi.closePlayback).not.toHaveBeenCalled()
    opens({ id: 'playback:1' })
    await vi.advanceTimersByTimeAsync(0)
    expect(rawApi.closePlayback).toHaveBeenCalledExactlyOnceWith('playback:1')
    expect(onFatal).not.toHaveBeenCalled()
  })
})
