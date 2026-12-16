import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  bellState, includesNotification, inboxStorageKey, readInboxFilters, toggleInboxType, writeInboxFilters,
} from '../../../src/notifications/filters'

describe('per-channel FTube inbox filters', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('keeps the three content choices independent, never hiding unknown or unrelated alerts', () => {
    const first = toggleInboxType(new Map(), 'creator', 'VIDEO')
    const second = toggleInboxType(first, 'creator', 'LIVESTREAM')
    expect(includesNotification(first, { channelId: 'creator', contentType: 'LIVESTREAM' })).toBe(true)
    expect(includesNotification(second, { channelId: 'creator', contentType: 'LIVESTREAM' })).toBe(false)
    expect(includesNotification(second, { channelId: 'creator', contentType: 'VIDEO' })).toBe(false)
    expect(includesNotification(second, { channelId: 'creator', contentType: 'POST' })).toBe(true)
    expect(includesNotification(second, { channelId: 'creator', contentType: 'OTHER' })).toBe(true)
    expect(includesNotification(second, { channelId: 'another', contentType: 'VIDEO' })).toBe(true)
    expect(includesNotification(second, { channelId: 'creator' })).toBe(true)
    expect(includesNotification(second, { contentType: 'VIDEO' })).toBe(true)
    expect(toggleInboxType(first, 'creator', 'VIDEO').size).toBe(0)
  })

  it('never represents local filters as increasing YouTube delivery', () => {
    expect([0, 1, 2, 3].map(count => bellState('ALL', count))).toEqual(['all', 'some', 'some', 'none'])
    expect([0, 1, 2, 3].map(count => bellState('PERSONALIZED', count))).toEqual(['some', 'some', 'some', 'none'])
    expect([0, 1, 2, 3].map(count => bellState('NONE', count))).toEqual(['none', 'none', 'none', 'none'])
    expect(bellState(undefined, 0)).toBe('unknown')
  })

  it('partitions browser storage by viewer, stores only disabled choices and rejects malformed entries', async () => {
    const data = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (name: string) => data.get(name) ?? null,
      setItem: (name: string, value: string) => { data.set(name, value) },
      removeItem: (name: string) => { data.delete(name) },
    })
    const first = await inboxStorageKey('synthetic viewer')
    const other = await inboxStorageKey('another synthetic viewer')
    expect(first).not.toContain('viewer')
    expect(first).not.toBe(other)
    writeInboxFilters(toggleInboxType(new Map(), 'creator', 'VIDEO'), first)
    expect(data.get(first)).toBe('{"creator":["VIDEO"]}')
    expect(readInboxFilters(other).size).toBe(0)
    expect(readInboxFilters(first).get('creator')).toEqual(['VIDEO'])
    data.set(first, '{"creator":["POST","POST","unknown"],"unrelated":4}')
    expect([...readInboxFilters(first)]).toEqual([['creator', ['POST']]])
    data.set(first, '{')
    expect(readInboxFilters(first).size).toBe(0)
    writeInboxFilters(new Map(), first)
    expect(data.has(first)).toBe(false)
  })
})
