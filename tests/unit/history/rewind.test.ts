import { describe, expect, it } from 'vite-plus/test'

import { DEFAULT_FEED_VIEW_SETTINGS } from '../../../src/feeds/settings'
import { summarizeRewind } from '../../../src/history/rewind'

const studio = { id: 'UCone', name: 'Workshop' }
const second = { id: 'UCtwo', name: 'Another studio' }
const video = (id: string, channel = studio) => ({ id, title: 'Film ' + id, channel })
const options = {
  now: new Date(2026, 0, 1, 0, 5),
  year: 2025,
  settings: DEFAULT_FEED_VIEW_SETTINGS,
  hideShorts: false,
  kind: 'all',
} as const

describe('Rewind', () => {
  it('counts distinct videos within one watch year and only ranks channels observed in that year', () => {
    const sections = [
      { title: 'Today', items: [video('a'), video('b', second)] },
      { title: 'Yesterday', items: [video('a'), video('a'), video('c', second)] },
      { title: 'Oct 2, 2025', items: [video('a'), video('d'), video('e')] },
      { title: 'Dec 31, 2024', items: [video('earlier')] },
    ]
    const result = summarizeRewind(sections, options)
    expect(result).toEqual({
      videos: 4, days: 2, channels: 2, unknownChannel: false, undated: false,
      top: [{ ...studio, count: 3 }, { ...second, count: 1 }],
    })
    expect(summarizeRewind(sections, { ...options, year: 2026 })).toMatchObject({ videos: 2, days: 1 })
    expect(summarizeRewind(sections, { ...options, year: 2023 })).toMatchObject({ videos: 0, top: [] })
  })

  it('uses a later copy to fill a missing byline once', () => {
    const items = [{ id: '1', title: 'One' }, video('1'), video('1')]
    const result = summarizeRewind([{ title: 'Yesterday', items }], options)
    expect(result).toMatchObject({ videos: 1, channels: 1, unknownChannel: false, top: [{ ...studio, count: 1 }] })
  })

  it('groups by supplied channel ID and keeps source order on ties', () => {
    const third = { id: 'UCthree', name: 'Workshop' }
    const fourth = { id: 'UCfour', name: 'Fourth' }
    const items = [video('1'), video('2', second), video('3', third), video('4', fourth), video('5', third)]
    const result = summarizeRewind([{ title: 'Yesterday', items }], options)
    expect(result.channels).toBe(4)
    expect(result.top).toEqual([{ ...third, count: 2 }, { ...studio, count: 1 }, { ...second, count: 1 }])
  })

  it('counts dated browser entries without inferring activity from uploads, durations or missing authors', () => {
    const items = [
      { id: 'private', watchedOn: '2025-01-01', title: 'Private title', durationSeconds: 7200, progressPercent: 50 },
      { id: 'noday', publishedText: '1 day ago', title: 'Undated title', channel: second },
      { ...video('invalid'), watchedOn: '2025-02-29' },
      { ...video('future'), watchedOn: '2026-01-02' },
    ]
    const result = summarizeRewind([{ items }], options)
    expect(result).toEqual({ videos: 1, days: 1, channels: 0, top: [], unknownChannel: true, undated: true })
    expect(JSON.stringify(result)).not.toMatch(/private|title|seconds|likes|topics|discovered/i)
    expect(summarizeRewind([{ items }], { ...options, year: 2026 }).videos).toBe(0)
  })

  it('honors hidden Shorts, blocked channels, hidden keywords, format and pending removals', () => {
    const items = [
      video('shown'), video('removed'), video('blocked', second), video('hiddenword'),
      { ...video('short'), isShort: true }, { ...video('live'), isLive: true }, { ...video('replay'), wasLive: true },
    ]
    const sections = [{ title: 'Yesterday', items }]
    const settings = { ...options.settings, blockedChannels: [second.id], blockedKeywords: ['hiddenword'] }
    const filter = { ...options, settings, hideShorts: true, removed: new Set(['removed']) }
    expect(summarizeRewind(sections, filter).videos).toBe(3)
    expect(summarizeRewind(sections, { ...filter, kind: 'live' }).videos).toBe(2)
    expect(summarizeRewind(sections, { ...filter, kind: 'shorts' }).videos).toBe(0)
    expect(summarizeRewind(sections, { ...filter, kind: 'videos' }).videos).toBe(1)
    expect(summarizeRewind(sections, {
      ...filter, settings: { ...settings, hide: { ...settings.hide, pastStreams: true, live: true } },
    }).videos).toBe(1)
  })
})
