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
    expect(result).toEqual({
      cookie: 'PREF=tz=UTC; SAPISID=abc123; SID=sid123',
      signedOut: false,
    })
  })

  it('retries an initial empty cookie read and recovers when cookies finish restoring', async () => {
    const cookie = vi.fn<() => Promise<string>>()
      .mockResolvedValueOnce('')
      .mockResolvedValueOnce('SAPISID=restored')

    const result = await readSession(cookie, { retries: 2, wait: noWait })
    expect(cookie).toHaveBeenCalledTimes(2)
    expect(result).toEqual({
      cookie: 'SAPISID=restored',
      signedOut: false,
    })
  })

  it('marks signedOut true when a non-empty YouTube cookie jar explicitly lacks SAPISID', async () => {
    const cookie = vi.fn(async () => 'VISITOR_INFO1_LIVE=xyz; PREF=tz=UTC')
    const result = await readSession(cookie, { retries: 1, wait: noWait })
    expect(cookie).toHaveBeenCalledTimes(2)
    expect(result).toEqual({ signedOut: true })
  })

  it('keeps signedOut false when all retries still return a completely empty string so persisted auth is not wiped', async () => {
    const cookie = vi.fn(async () => '')
    const result = await readSession(cookie, { retries: 2, wait: noWait })
    expect(cookie).toHaveBeenCalledTimes(3)
    expect(result).toEqual({ signedOut: false })
  })

  it('stops retrying when isActive returns false mid-attempt', async () => {
    let active = true
    const cookie = vi.fn(async () => {
      active = false
      return ''
    })
    const result = await readSession(cookie, { retries: 2, wait: noWait, isActive: () => active })
    expect(cookie).toHaveBeenCalledTimes(1)
    expect(result).toEqual({ signedOut: false })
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
      expect(result).toEqual({ signedOut: false })
    } finally {
      vi.useRealTimers()
    }
  })
})
