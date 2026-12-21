import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  bellState,
  INBOX_KEY_PREFIX,
  inboxStorageKey,
  includesNotification,
  readAllInboxFilterPreferences,
  readInboxFilters,
  restoreInboxFilterPreferences,
  subscribeInboxFilters,
  switchInboxType,
  toggleInboxType,
  writeInboxFilters,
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

  it('switches a type from how it shows, on what is stored now or, while that cannot be read, on what shows', () => {
    const [none, post] = [new Map(), toggleInboxType(new Map(), 'creator', 'POST')]
    expect(switchInboxType(none, none, 'creator', 'POST')).toEqual(post)
    // another tab turned it off already, and this one, which still shows it on, is asked to
    expect(switchInboxType(post, none, 'creator', 'POST')).toEqual(post)
    expect(switchInboxType(none, post, 'creator', 'POST')).toEqual(none)
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('SecurityError') } })
    expect(readInboxFilters('key', post)).toBe(post)
    expect(readInboxFilters('key').size).toBe(0)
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
    expect(writeInboxFilters(new Map(), first)).toBe(true)
    expect(data.has(first)).toBe(false)
    vi.stubGlobal('localStorage', { setItem: () => { throw new Error('QuotaExceededError') } })
    expect(writeInboxFilters(toggleInboxType(new Map(), 'creator', 'VIDEO'), first)).toBe(false)
  })

  it('reads, restores, notifies subscribers, and rejects non-hash keys cleanly', async () => {
    const data = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (name: string) => data.get(name) ?? null,
      setItem: (name: string, value: string) => { data.set(name, value) },
      removeItem: (name: string) => { data.delete(name) },
      key: (index: number) => [...data.keys()][index] ?? null,
      get length() { return data.size },
    })
    const keyA = await inboxStorageKey('brand:UCa')
    const keyB = await inboxStorageKey('handle:@viewer')
    const hashA = keyA.slice(INBOX_KEY_PREFIX.length)
    const hashB = keyB.slice(INBOX_KEY_PREFIX.length)
    let events = 0
    const off = subscribeInboxFilters(() => { events++ })

    writeInboxFilters(toggleInboxType(new Map(), 'UC1', 'POST'), keyA)
    writeInboxFilters(toggleInboxType(toggleInboxType(new Map(), 'UC2', 'VIDEO'), 'UC2', 'POST'), keyA)
    expect(events).toBeGreaterThanOrEqual(2)
    data.set(`${INBOX_KEY_PREFIX}not-a-hash`, '{"UC3":["VIDEO"]}')
    expect(readAllInboxFilterPreferences()).toEqual({
      [hashA]: { UC2: ['VIDEO', 'POST'] },
    })

    restoreInboxFilterPreferences({
      [hashB]: { UC9: ['POST', 'VIDEO'] },
      'invalid-hash': { UC8: ['VIDEO'] },
    })
    expect(data.has(keyA)).toBe(false)
    expect(JSON.parse(data.get(keyB)!)).toEqual({ UC9: ['VIDEO', 'POST'] })
    expect(readAllInboxFilterPreferences()).toEqual({
      [hashB]: { UC9: ['VIDEO', 'POST'] },
    })
    off()
  })
})
