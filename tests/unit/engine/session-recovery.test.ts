import type { SessionRead } from '../../../src/engine/session-recovery'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { afterCloudCheck, canReloadForSession, setSessionRecoveryHandler, watchSessionRecovery } from '../../../src/engine/session-recovery'

describe('recovering a saved sign-in', () => {
  const page = new EventTarget()
  const doc = Object.assign(new EventTarget(), { hidden: false })
  const recovered = vi.fn()
  let stop: (() => void) | undefined

  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('window', page)
    doc.hidden = false
    vi.stubGlobal('document', doc)
    recovered.mockClear()
    setSessionRecoveryHandler(recovered)
  })

  afterEach(() => {
    stop?.()
    stop = undefined
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('waits for a replacement frame when the last cloud read is overtaken', async () => {
    const waiting = Promise.withResolvers<SessionRead>()
    const read = vi.fn<() => Promise<SessionRead>>()
      .mockResolvedValueOnce({})
      .mockReturnValueOnce(waiting.promise)
      .mockResolvedValue({ cookie: 'synthetic' })
    const missing = vi.fn()
    let attached!: () => void
    stop = watchSessionRecovery({ read, current: () => true, onInstalled: listener => {
      attached = listener
      return () => {}
    } })
    afterCloudCheck(missing)
    await vi.advanceTimersByTimeAsync(12_000)
    expect(read).toHaveBeenCalledTimes(2)
    expect(missing).not.toHaveBeenCalled()
    attached()
    waiting.resolve({})
    await vi.advanceTimersByTimeAsync(15_000)
    expect(recovered).toHaveBeenCalledOnce()
    expect(missing).not.toHaveBeenCalled()
  })

  it.each(['missing', 'error', 'sign-out', 'closed'] as const)('ends the initial cloud check once (%s)', async outcome => {
    const read = vi.fn<() => Promise<SessionRead>>().mockResolvedValue({})
    const missing = vi.fn()
    let active = true
    stop = watchSessionRecovery({ read, current: () => active, onInstalled: () => () => {} })
    afterCloudCheck(missing)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(missing).not.toHaveBeenCalled()
    if (outcome === 'error') read.mockRejectedValue(new Error('unavailable'))
    if (outcome === 'sign-out') active = false
    if (outcome === 'closed') stop()
    await vi.advanceTimersByTimeAsync(2_000)
    page.dispatchEvent(new Event('online'))
    await vi.advanceTimersByTimeAsync(15_000)
    expect(missing).toHaveBeenCalledTimes(outcome === 'missing' || outcome === 'error' ? 1 : 0)
    expect(recovered).not.toHaveBeenCalled()
    const next = vi.fn()
    afterCloudCheck(next)
    expect(next).toHaveBeenCalledOnce()
  })

  it('retries a same-document restore after a long background suspension, then removes every listener', async () => {
    const read = vi.fn<() => Promise<SessionRead>>().mockResolvedValue({})
    const detach = vi.fn()
    doc.hidden = true
    stop = watchSessionRecovery({ read, current: () => true, onInstalled: () => detach })
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(read).not.toHaveBeenCalled()
    doc.hidden = false
    doc.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(1)
    expect(read).toHaveBeenCalledTimes(1)
    // A visibility event can reach the app before storage has been reconciled in the frame.
    read.mockResolvedValue({ cookie: 'synthetic' })
    await vi.advanceTimersByTimeAsync(4_000)
    expect(recovered).toHaveBeenCalledExactlyOnceWith()
    expect(detach).toHaveBeenCalledOnce()
    doc.dispatchEvent(new Event('visibilitychange'))
    page.dispatchEvent(new Event('pageshow'))
    page.dispatchEvent(new Event('online'))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('stops polling when storage stays empty and checks again after a real page return', async () => {
    const read = vi.fn<() => Promise<SessionRead>>().mockResolvedValue({})
    stop = watchSessionRecovery({ read, current: () => true })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(read).toHaveBeenCalledTimes(3)
    expect(recovered).not.toHaveBeenCalled()
    read.mockResolvedValue({ cookie: 'synthetic' })
    page.dispatchEvent(new Event('pageshow'))
    await vi.advanceTimersByTimeAsync(1)
    expect(recovered).toHaveBeenCalledOnce()
  })

  it.each(['sign-out', 'engine close'] as const)('ignores a pending result after %s', async action => {
    let active = true
    const waiting = Promise.withResolvers<SessionRead>()
    const read = vi.fn(() => waiting.promise)
    stop = watchSessionRecovery({ read, current: () => active })
    page.dispatchEvent(new Event('online'))
    page.dispatchEvent(new Event('pageshow'))
    await vi.advanceTimersByTimeAsync(1_000)
    expect(read).toHaveBeenCalledTimes(1)
    if (action === 'sign-out') active = false
    else stop()
    waiting.resolve({ cookie: 'synthetic' })
    await vi.advanceTimersByTimeAsync(30_000)
    expect(recovered).not.toHaveBeenCalled()
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('coalesces wake events while a read is pending and checks a reinstalled frame again', async () => {
    const waiting = Promise.withResolvers<SessionRead>()
    const read = vi.fn<() => Promise<SessionRead>>()
      .mockReturnValueOnce(waiting.promise)
      .mockResolvedValueOnce({ cookie: 'synthetic' })
    let installed!: () => void
    stop = watchSessionRecovery({ read, current: () => true, onInstalled: listener => {
      installed = listener
      return () => {}
    } })
    installed()
    page.dispatchEvent(new Event('online'))
    installed()
    expect(read).toHaveBeenCalledTimes(1)
    waiting.resolve({})
    await vi.advanceTimersByTimeAsync(30_000)
    expect(read).toHaveBeenCalledTimes(2)
    expect(recovered).toHaveBeenCalledOnce()
  })

  it('uses only a tab-local time to bound automatic reloads, even on repeated cold starts', () => {
    const values = new Map<string, string>()
    vi.stubGlobal('sessionStorage', { getItem: (k: string) => values.get(k), setItem: (k: string, v: string) => values.set(k, v) })
    expect(canReloadForSession()).toBe(true)
    expect([...values.values()]).toEqual([String(Date.now())])
    vi.advanceTimersByTime(59_999)
    expect(canReloadForSession()).toBe(false)
    vi.advanceTimersByTime(1)
    expect(canReloadForSession()).toBe(true)
    vi.stubGlobal('sessionStorage', { getItem: () => { throw new Error('Storage denied') } })
    expect(canReloadForSession()).toBe(false)
  })
})
