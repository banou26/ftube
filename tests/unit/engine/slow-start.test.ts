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

  it('ends after 30 s where neither comes', async () => {
    vi.useFakeTimers()
    const { lineIsBusy } = await start(3_400)
    vi.advanceTimersByTime(29_999)
    expect(lineIsBusy()).toBe(true)
    vi.advanceTimersByTime(1)
    expect(lineIsBusy()).toBe(false)
  })
})
