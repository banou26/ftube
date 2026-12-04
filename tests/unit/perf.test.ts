import { describe, expect, it, vi } from 'vite-plus/test'

describe('startup milestones', () => {
  it('invokes onStartupMilestone when marked later and immediately if already marked', async () => {
    vi.resetModules()
    const { markStartup, onStartupMilestone, startupTiming } = await import('../../src/perf')
    const lateListener = vi.fn()
    const unsubscribedListener = vi.fn()

    const unsubscribe = onStartupMilestone('first-frame', unsubscribedListener)
    unsubscribe()
    onStartupMilestone('first-frame', lateListener)
    expect(lateListener).not.toHaveBeenCalled()

    markStartup('first-frame')
    expect(lateListener).toHaveBeenCalledTimes(1)
    expect(unsubscribedListener).not.toHaveBeenCalled()
    expect(startupTiming('first-frame')).toBeTypeOf('number')

    const immediateListener = vi.fn()
    onStartupMilestone('first-frame', immediateListener)
    expect(immediateListener).toHaveBeenCalledTimes(1)
  })

  it('supports feed-ready milestone before and after marking', async () => {
    vi.resetModules()
    const { markStartup, onStartupMilestone, startupTiming } = await import('../../src/perf')
    const waiting = vi.fn()
    onStartupMilestone('feed-ready', waiting)
    expect(waiting).not.toHaveBeenCalled()

    markStartup('feed-ready')
    expect(waiting).toHaveBeenCalledTimes(1)
    expect(startupTiming('feed-ready')).toBeTypeOf('number')

    const immediate = vi.fn()
    onStartupMilestone('feed-ready', immediate)
    expect(immediate).toHaveBeenCalledTimes(1)
  })
})
