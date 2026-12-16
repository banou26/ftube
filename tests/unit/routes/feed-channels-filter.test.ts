import type { Group } from '../../../src/groups/store'
import type { SubscribedChannelItem } from '../../../src/routes/feed-channels-filter'

import { describe, expect, it } from 'vite-plus/test'

import {
  filterAndSortChannels,
  formatLocalDateInput,
  inactiveThresholdMs,
  newestUpload,
  parseDateRange,
  parseSubscribers,
  relativeDateRange,
} from '../../../src/routes/feed-channels-filter'

const NOW = Date.parse('2026-11-22T00:00:00Z')
const daysAgo = (days: number) => new Date(NOW - days * 86_400_000).toISOString()

const channels: SubscribedChannelItem[] = [
  { id: 'UC1', name: 'Zeta Coding', handle: '@zetacode', subscriberCountText: '85K subscribers', description: 'Systems programming' },
  { id: 'UC2', name: 'Alpha Art', handle: '@alphaart', subscriberCountText: '1.2M subscribers', description: 'Digital painting' },
  { id: 'UC3', name: 'Middle Music', handle: '@middlemusic', subscriberCountText: '420 subscribers', description: 'Piano covers' },
  { id: 'UC4', name: 'Dormant Channel', handle: '@dormant', subscriberCountText: '12.5K subscribers', description: 'Old archive' },
]

const groups: Group[] = [
  {
    id: 'g1',
    name: 'Tech',
    emoji: '💻',
    channels: [{ id: 'UC1', name: 'Zeta Coding' }],
    updatedAt: 1,
  },
]

const lastUploadAt: Record<string, string | null | undefined> = {
  UC1: daysAgo(2),
  UC2: daysAgo(20),
  UC3: daysAgo(120),
  UC4: daysAgo(400),
}

describe('parseSubscribers', () => {
  it('parses plain counts and K/M/B suffixes', () => {
    expect(parseSubscribers('420 subscribers')).toBe(420)
    expect(parseSubscribers('1,234 subscribers')).toBe(1234)
    expect(parseSubscribers('12.5K subscribers')).toBe(12_500)
    expect(parseSubscribers('1.2M subscribers')).toBe(1_200_000)
    expect(parseSubscribers('2.5B subscribers')).toBe(2_500_000_000)
    expect(parseSubscribers(undefined)).toBeUndefined()
    expect(parseSubscribers('No subscribers')).toBeUndefined()
  })
})

describe('filterAndSortChannels', () => {
  const base = { query: '', groupId: 'all', groups, activity: 'all' as const, sort: 'default' as const, lastUploadAt, now: NOW }

  it('distinguishes empty upload history from unparseable timestamps before bulk inactivity actions', () => {
    expect(newestUpload([])).toBeNull()
    expect(newestUpload([{ publishedAt: daysAgo(20) }, { publishedAt: daysAgo(2) }])).toBe(daysAgo(2))
    expect(newestUpload([{ publishedAt: 'unknown' }])).toBeUndefined()
    expect(newestUpload([{ publishedAt: daysAgo(500) }, {}])).toBeUndefined()
    const checked = { UC1: 'invalid', UC2: undefined, UC3: null, UC4: daysAgo(500) }
    expect(filterAndSortChannels(channels, { ...base, activity: 'inactive-365d', lastUploadAt: checked }).map(c => c.id)).toEqual(['UC3', 'UC4'])
  })

  it('matches query against name, handle, and description', () => {
    expect(filterAndSortChannels(channels, { ...base, query: 'alpha' }).map(c => c.id)).toEqual(['UC2'])
    expect(filterAndSortChannels(channels, { ...base, query: '@middle' }).map(c => c.id)).toEqual(['UC3'])
    expect(filterAndSortChannels(channels, { ...base, query: 'systems' }).map(c => c.id)).toEqual(['UC1'])
  })

  it('filters by group membership (including subfolders) or ungrouped', () => {
    expect(filterAndSortChannels(channels, { ...base, groupId: 'g1' }).map(c => c.id)).toEqual(['UC1'])
    expect(filterAndSortChannels(channels, { ...base, groupId: 'ungrouped' }).map(c => c.id)).toEqual(['UC2', 'UC3', 'UC4'])
    const nested: Group[] = [
      ...groups,
      { id: 'g2', name: 'Art', emoji: '🎨', parentId: 'g1', channels: [{ id: 'UC2', name: 'Alpha Art' }], updatedAt: 2 },
    ]
    expect(filterAndSortChannels(channels, { ...base, groups: nested, groupId: 'g1' }).map(c => c.id)).toEqual(['UC1', 'UC2'])
    expect(filterAndSortChannels(channels, { ...base, groups: nested, groupId: 'g2' }).map(c => c.id)).toEqual(['UC2'])
  })

  it('filters by last video posted window and inactivity', () => {
    expect(filterAndSortChannels(channels, { ...base, activity: '7d' }).map(c => c.id)).toEqual(['UC1'])
    expect(filterAndSortChannels(channels, { ...base, activity: '30d' }).map(c => c.id)).toEqual(['UC1', 'UC2'])
    expect(filterAndSortChannels(channels, { ...base, activity: '365d' }).map(c => c.id)).toEqual(['UC1', 'UC2', 'UC3'])
    expect(filterAndSortChannels(channels, { ...base, activity: 'inactive-365d' }).map(c => c.id)).toEqual(['UC4'])
  })

  it('excludes channels whose upload dates are not loaded yet from activity filters and treats null as inactive', () => {
    const partial = { UC1: daysAgo(2), UC4: null }
    expect(filterAndSortChannels(channels, { ...base, activity: '7d', lastUploadAt: partial }).map(c => c.id)).toEqual(['UC1'])
    expect(filterAndSortChannels(channels, { ...base, activity: 'inactive-365d', lastUploadAt: partial }).map(c => c.id)).toEqual(['UC4'])
  })

  it('sorts by name, subscribers, and upload date', () => {
    expect(filterAndSortChannels(channels, { ...base, sort: 'name-asc' }).map(c => c.id)).toEqual(['UC2', 'UC4', 'UC3', 'UC1'])
    expect(filterAndSortChannels(channels, { ...base, sort: 'name-desc' }).map(c => c.id)).toEqual(['UC1', 'UC3', 'UC4', 'UC2'])
    expect(filterAndSortChannels(channels, { ...base, sort: 'subscribers' }).map(c => c.id)).toEqual(['UC2', 'UC1', 'UC4', 'UC3'])
    expect(filterAndSortChannels(channels, { ...base, sort: 'latest-upload' }).map(c => c.id)).toEqual(['UC1', 'UC2', 'UC3', 'UC4'])
    expect(filterAndSortChannels(channels, { ...base, sort: 'oldest-upload' }).map(c => c.id)).toEqual(['UC4', 'UC3', 'UC2', 'UC1'])
  })

  it('parses and filters custom upload date ranges cleanly', () => {
    const localDayIso = (y: number, m: number, d: number, hour = 12) => new Date(y, m - 1, d, hour, 0, 0, 0).toISOString()
    const datedUploads = {
      UC1: localDayIso(2026, 6, 15, 18),
      UC2: localDayIso(2026, 5, 20, 9),
      UC3: localDayIso(2026, 1, 10, 0),
      UC4: null,
    }

    expect(parseDateRange({ from: '2026-05-01', to: '2026-06-30' })).toEqual({
      fromMs: new Date(2026, 4, 1, 0, 0, 0, 0).getTime(),
      toMs: new Date(2026, 5, 30, 23, 59, 59, 999).getTime(),
      inverted: false,
    })
    expect(parseDateRange({ from: '2026-06-20', to: '2026-06-01' }).inverted).toBe(true)
    expect(parseDateRange({ from: '2026-02-31', to: 'not-a-date' })).toEqual({
      fromMs: undefined,
      toMs: undefined,
      inverted: false,
    })

    // Inclusive bounds match both boundary days in local time
    expect(filterAndSortChannels(channels, {
      ...base,
      activity: 'custom',
      dateRange: { from: '2026-05-20', to: '2026-06-15' },
      lastUploadAt: datedUploads,
    }).map(c => c.id)).toEqual(['UC1', 'UC2'])

    // Open-ended start / end bounds
    expect(filterAndSortChannels(channels, {
      ...base,
      activity: 'custom',
      dateRange: { from: '2026-06-01' },
      lastUploadAt: datedUploads,
    }).map(c => c.id)).toEqual(['UC1'])
    expect(filterAndSortChannels(channels, {
      ...base,
      activity: 'custom',
      dateRange: { to: '2026-05-25' },
      lastUploadAt: datedUploads,
    }).map(c => c.id)).toEqual(['UC2', 'UC3'])

    // Empty range leaves all channels visible; inverted range matches none; missing dates excluded when bounded
    expect(filterAndSortChannels(channels, {
      ...base,
      activity: 'custom',
      dateRange: {},
      lastUploadAt: { UC1: datedUploads.UC1 },
    }).map(c => c.id)).toEqual(['UC1', 'UC2', 'UC3', 'UC4'])
    expect(filterAndSortChannels(channels, {
      ...base,
      activity: 'custom',
      dateRange: { from: '2026-06-20', to: '2026-06-01' },
      lastUploadAt: datedUploads,
    })).toEqual([])
    expect(filterAndSortChannels(channels, {
      ...base,
      activity: 'custom',
      dateRange: { from: '2025-01-01', to: '2027-01-01' },
      lastUploadAt: { UC1: datedUploads.UC1, UC4: null },
    }).map(c => c.id)).toEqual(['UC1'])

    const refNow = new Date(2026, 5, 15, 12, 0, 0, 0).getTime()
    expect(formatLocalDateInput(refNow)).toBe('2026-06-15')
    expect(relativeDateRange(14, refNow)).toEqual({ from: '2026-06-01', to: '2026-06-15' })
  })

  it('retains unchecked pending channels below confirmed matches when includePending is true', () => {
    const partialUploads = {
      UC2: null,
      UC3: daysAgo(2),
    }

    // Without includePending, unresolved channels are hidden (even UC1/UC4). With it, confirmed UC3 moves first, non-matching UC2 drops, and pending UC1/UC4 remain visible.
    expect(filterAndSortChannels(channels, {
      ...base,
      activity: '7d',
      lastUploadAt: partialUploads,
      includePending: true,
      now: NOW,
    }).map(c => c.id)).toEqual(['UC3', 'UC1', 'UC4'])

    // Works with custom non-inverted ranges and keeps inverted ranges empty even when pending.
    expect(filterAndSortChannels(channels, {
      ...base,
      activity: 'custom',
      dateRange: { from: '2026-06-01', to: '2026-06-20' },
      lastUploadAt: { UC1: '2026-06-15T00:00:00Z', UC2: '2026-05-01T00:00:00Z' },
      includePending: true,
      now: NOW,
    }).map(c => c.id)).toEqual(['UC1', 'UC3', 'UC4'])

    expect(filterAndSortChannels(channels, {
      ...base,
      activity: 'custom',
      dateRange: { from: '2026-06-20', to: '2026-06-01' },
      lastUploadAt: {},
      includePending: true,
      now: NOW,
    })).toEqual([])
  })

  it('filters custom inactive durations across days, months, years and rejects invalid amounts', () => {
    expect(inactiveThresholdMs({ amount: 30, unit: 'days' })).toBe(30 * 86_400_000)
    expect(inactiveThresholdMs({ amount: 3, unit: 'months' })).toBe(90 * 86_400_000)
    expect(inactiveThresholdMs({ amount: 2, unit: 'years' })).toBe(730 * 86_400_000)
    expect(inactiveThresholdMs({ amount: 0, unit: 'months' })).toBeUndefined()
    expect(inactiveThresholdMs({ amount: -4, unit: 'days' })).toBeUndefined()
    expect(inactiveThresholdMs({ amount: Number.NaN, unit: 'years' })).toBeUndefined()

    // UC1: 2d, UC2: 20d, UC3: 120d, UC4: 400d
    expect(filterAndSortChannels(channels, {
      ...base,
      activity: 'inactive-custom',
      inactiveRange: { amount: 90, unit: 'days' },
    }).map(c => c.id)).toEqual(['UC3', 'UC4'])

    expect(filterAndSortChannels(channels, {
      ...base,
      activity: 'inactive-custom',
      inactiveRange: { amount: 6, unit: 'months' },
    }).map(c => c.id)).toEqual(['UC4'])

    expect(filterAndSortChannels(channels, {
      ...base,
      activity: 'inactive-custom',
      inactiveRange: { amount: 15, unit: 'days' },
    }).map(c => c.id)).toEqual(['UC2', 'UC3', 'UC4'])

    expect(filterAndSortChannels(channels, {
      ...base,
      activity: 'inactive-custom',
      inactiveRange: { amount: 0, unit: 'months' },
    })).toEqual([])

    // Treats null upload history as inactive and excludes pending when includePending is false.
    expect(filterAndSortChannels(channels, {
      ...base,
      activity: 'inactive-custom',
      inactiveRange: { amount: 3, unit: 'months' },
      lastUploadAt: { UC1: daysAgo(2), UC4: null },
      includePending: false,
    }).map(c => c.id)).toEqual(['UC4'])

    expect(filterAndSortChannels(channels, {
      ...base,
      activity: 'inactive-custom',
      inactiveRange: { amount: 3, unit: 'months' },
      lastUploadAt: { UC1: daysAgo(2), UC4: null },
      includePending: true,
    }).map(c => c.id)).toEqual(['UC4', 'UC2', 'UC3'])
  })
})
