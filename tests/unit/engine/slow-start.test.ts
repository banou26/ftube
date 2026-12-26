import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

describe('a slow start', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.stubGlobal('document', { documentElement: { dataset: {} } })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  const start = async (startedAt: number) => {
    const slowStart = await import('../../../src/engine/slow-start')
    slowStart.noteStart(startedAt)
    return slowStart
  }

  it('is one where the app\'s own code came late', async () => {
    const { lineIsBusy, noteStart } = await start(600)
    expect(lineIsBusy()).toBe(false)
    noteStart(3_400)
    expect(lineIsBusy()).toBe(true)
  })

  it('is also a later one, whose code comes at once, after a video that the line brought slowly', async () => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    })
    const { lineIsBusy, noteLineSpeed, noteStart } = await start(600)
    noteLineSpeed(3_495_000)
    noteStart(600)
    expect(lineIsBusy()).toBe(false)
    noteLineSpeed(508_000)
    expect(lineIsBusy()).toBe(false)
    noteStart(600)
    expect(lineIsBusy()).toBe(true)
    expect(document.documentElement.dataset.line).toBe('busy')
  })

  it('ends with the first picture, or with what the page was opened for', async () => {
    const { lineIsBusy } = await start(3_400)
    const { markStartup } = await import('../../../src/perf')
    markStartup('engine-ready')
    expect(lineIsBusy()).toBe(true)
    markStartup('first-frame')
    expect(lineIsBusy()).toBe(false)

    vi.resetModules()
    const next = await start(3_400)
    next.freeLine()
    expect(next.lineIsBusy()).toBe(false)
  })

  it('stays one for what asks later whether it was', async () => {
    const { freeLine, startedSlowly, noteStart } = await start(3_400)
    freeLine()
    expect(startedSlowly()).toBe(true)
    noteStart(600)
    expect(startedSlowly()).toBe(false)
  })

  it('lasts however long somebody looks at a list, and 120 s where a player then shows nothing', async () => {
    vi.useFakeTimers()
    const { lineIsBusy } = await start(3_400)
    const { markStartup } = await import('../../../src/perf')
    vi.advanceTimersByTime(600_000)
    expect(lineIsBusy()).toBe(true)
    markStartup('player-attached')
    vi.advanceTimersByTime(119_999)
    expect(lineIsBusy()).toBe(true)
    vi.advanceTimersByTime(1)
    expect(lineIsBusy()).toBe(false)
  })
})
