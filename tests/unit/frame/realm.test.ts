import { describe, expect, it, vi } from 'vite-plus/test'

import { AGENT_REPLACED, AGENT_UNAVAILABLE } from '../../../src/engine/agent-host'
import { readSession } from '../../../src/frame/realm'

const noWait = async () => {}

describe('readSession', () => {
  it('retries transient agent errors and recovers when a subsequent attempt returns SAPISID', async () => {
    const cookie = vi.fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error(AGENT_REPLACED))
      .mockRejectedValueOnce(new Error(AGENT_UNAVAILABLE))
      .mockResolvedValueOnce('PREF=tz=UTC; SAPISID=abc123; SID=sid123')

    const result = await readSession(cookie, { retries: 2, wait: noWait })
    expect(cookie).toHaveBeenCalledTimes(3)
    expect(result).toBe('PREF=tz=UTC; SAPISID=abc123; SID=sid123')
  })

  it('retries an initial empty cookie read and recovers when cookies finish restoring', async () => {
    const cookie = vi.fn<() => Promise<string>>()
      .mockResolvedValueOnce('')
      .mockResolvedValueOnce('SAPISID=restored')

    const result = await readSession(cookie, { retries: 2, wait: noWait })
    expect(cookie).toHaveBeenCalledTimes(2)
    expect(result).toBe('SAPISID=restored')
  })

  it.each(['VISITOR_INFO1_LIVE=xyz; PREF=tz=UTC', 'SAPISID=', 'SAPISID=; PREF=xyz', 'SAPISID=   '])('withholds access for an incomplete read of %s', async value => {
    const cookie = vi.fn(async () => value)
    const result = await readSession(cookie, { retries: 1, wait: noWait })
    expect(cookie).toHaveBeenCalledTimes(2)
    expect(result).toBeUndefined()
  })

  it('withholds access when all attempts return an empty string', async () => {
    const cookie = vi.fn(async () => '')
    const result = await readSession(cookie, { retries: 2, wait: noWait })
    expect(cookie).toHaveBeenCalledTimes(3)
    expect(result).toBeUndefined()
  })

  it('stops retrying when isActive returns false mid-attempt', async () => {
    let active = true
    const cookie = vi.fn(async () => {
      active = false
      return ''
    })
    const result = await readSession(cookie, { retries: 2, wait: noWait, isActive: () => active })
    expect(cookie).toHaveBeenCalledTimes(1)
    expect(result).toBeUndefined()
  })

  it('stops retrying once timeoutMs elapses while waiting on a hung cookie read', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const cookie = vi.fn(() => new Promise<string>((_resolve, reject) => {
        setTimeout(() => reject(new Error('timed out')), 30_000)
      }))
      const pending = readSession(cookie, { retries: 2, timeoutMs: 30_000 })
      await vi.advanceTimersByTimeAsync(30_000)
      const result = await pending
      expect(cookie).toHaveBeenCalledTimes(1)
      expect(result).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it('bounds the whole startup read when a retry outlives the remaining budget', async () => {
    vi.useFakeTimers()
    try {
      const late = Promise.withResolvers<string>()
      const cookie = vi.fn(async () => '').mockImplementationOnce(async () => '').mockImplementationOnce(() => late.promise)
      const settled = vi.fn()
      const pending = readSession(cookie, { timeoutMs: 1_000 }).then(settled)
      await vi.advanceTimersByTimeAsync(1_000)
      expect(cookie).toHaveBeenCalledTimes(2)
      expect(settled).toHaveBeenCalledExactlyOnceWith(undefined)
      late.resolve('SAPISID=late')
      await pending
      expect(settled).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })
})
