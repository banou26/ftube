import { describe, expect, it } from 'vite-plus/test'

import { EMPTY_HISTORY_PAGES_LIMIT, historyTimeline, matchesHistoryFilter } from '../../../src/routes/history-filter'

describe('matchesHistoryFilter', () => {
  const video = { title: 'Shader Tutorial', isShort: false, channel: { id: 'UC1', name: 'Graphics Lab' } }
  const short = { title: 'Quick Tip', isShort: true, channel: { id: 'UC2', name: 'Tips Daily' } }

  it('filters by videos and shorts type', () => {
    expect(matchesHistoryFilter(video, { type: 'all' })).toBe(true)
    expect(matchesHistoryFilter(short, { type: 'all' })).toBe(true)
    expect(matchesHistoryFilter(video, { type: 'videos' })).toBe(true)
    expect(matchesHistoryFilter(short, { type: 'videos' })).toBe(false)
    expect(matchesHistoryFilter(video, { type: 'shorts' })).toBe(false)
    expect(matchesHistoryFilter(short, { type: 'shorts' })).toBe(true)
  })

  it('respects hideShorts regardless of selected type', () => {
    expect(matchesHistoryFilter(short, { type: 'all', hideShorts: true })).toBe(false)
    expect(matchesHistoryFilter(short, { type: 'shorts', hideShorts: true })).toBe(false)
    expect(matchesHistoryFilter(video, { type: 'all', hideShorts: true })).toBe(true)
  })

  it('filters by channel group membership and case-insensitive search query', () => {
    const channelIds = new Set(['UC1'])
    expect(matchesHistoryFilter(video, { type: 'all', channelIds })).toBe(true)
    expect(matchesHistoryFilter(short, { type: 'all', channelIds })).toBe(false)
    expect(matchesHistoryFilter({ title: 'No Channel' }, { type: 'all', channelIds })).toBe(false)

    expect(matchesHistoryFilter(video, { type: 'all', query: 'shader' })).toBe(true)
    expect(matchesHistoryFilter(video, { type: 'all', query: 'GRAPHICS' })).toBe(true)
    expect(matchesHistoryFilter(video, { type: 'all', query: 'music' })).toBe(false)
  })
})

describe('watch history timeline', () => {
  const now = new Date(2026, 0, 1, 0, 15)
  const video = { id: 'v', title: 'Video', publishedText: '3 years ago', progressPercent: 50 }
  const short = { id: 's', title: 'Short', isShort: true }
  const stream = { id: 'l', title: 'Stream', isLive: true }
  const replay = { id: 'r', title: 'Replay', publishedText: 'Streamed 3 months ago' }
  const unknown = { id: 'u', title: 'Undated', publishedText: '1 minute ago' }
  const pages: Parameters<typeof historyTimeline>[0] = [
    { sections: [
      { title: 'Today', items: [video, short] },
      { title: 'Yesterday', items: [stream] },
    ] },
    { sections: [
      { title: 'Dec 31, 2025', items: [stream, replay] },
      { items: [unknown] },
    ] },
  ]
  const options = { now, order: 'Newest', filter: { type: 'all' } } as const

  it('uses the local watch day, merges page overlaps and sorts whole days without losing progress', () => {
    const newest = historyTimeline(pages, options)
    expect(newest.sections.map(group => group.title)).toEqual(['Today', 'Yesterday', 'Date unavailable'])
    expect(newest.sections.map(group => group.watchedOn)).toEqual(['2026-01-01', '2025-12-31', undefined])
    expect(newest.sections[0]?.items[0]).toBe(video)
    const oldest = historyTimeline(pages, { ...options, order: 'Oldest' })
    expect(oldest.sections.map(group => group.items)).toEqual([[stream, replay], [video, short], [unknown]])
    expect(oldest.days.get('v')).toBe('2026-01-01')
    expect(oldest.days.has('u')).toBe(false)
  })

  it('applies inclusive bounds to watch days and excludes unknown dates without using upload dates', () => {
    for (const range of [{ to: '2025-12-31' }, { from: '2025-12-31', to: '2025-12-31' }]) {
      const result = historyTimeline(pages, { ...options, filter: { type: 'all', ...range } })
      expect(result.sections.map(group => group.items)).toEqual([[stream, replay]])
    }
    const recent = historyTimeline(pages, { ...options, filter: { type: 'all', from: '2026-01-01' } })
    expect(recent.sections.map(group => group.items)).toEqual([[video, short]])
    const inverted = historyTimeline(pages, { ...options, filter: { type: 'all', from: '2026-01-01', to: '2025-12-31' } })
    expect(inverted.sections).toEqual([])
  })

  it('restores dated headings on search only for IDs previously seen and excludes undated matches from ranges', () => {
    const knownDays = historyTimeline(pages, options).days
    const results = [{ sections: [{ title: 'Search results', items: [unknown, video, replay] }] }]
    const search = historyTimeline(results, { ...options, knownDays })
    expect(search.sections.map(group => group.title)).toEqual(['Today', 'Yesterday', 'Date unavailable'])
    expect(historyTimeline(results, { ...options, knownDays, filter: { type: 'all', from: '2026-01-01' } })
      .sections.map(group => group.items)).toEqual([[video]])
  })

  it('filters current and past streams independently of short and regular videos', () => {
    const live = historyTimeline(pages, { ...options, filter: { type: 'live' } })
    expect(live.sections.map(group => group.items)).toEqual([[stream, replay]])
    const videos = historyTimeline(pages, { ...options, filter: { type: 'videos' } })
    expect(videos.sections.map(group => group.items)).toEqual([[video], [unknown]])
    expect(matchesHistoryFilter({ title: 'Live tutorial' }, { type: 'live' })).toBe(false)
    expect(matchesHistoryFilter({ title: 'Replay', wasLive: true }, { type: 'live' })).toBe(true)
  })

  it('uses local days already stored in an import and preserves unfamiliar headings', () => {
    const entries = [
      { ...video, watchedOn: '2025-10-03' }, { ...short, watchedOn: '2025-10-02' },
      { ...replay, heading: 'Last week' }, { ...unknown, watchedOn: '2025-02-29' },
    ]
    const history = [{ sections: [{ items: entries }] }]
    expect(historyTimeline(history, options).sections.map(section => section.title))
      .toEqual(['Oct 3, 2025', 'Oct 2, 2025', 'Last week', 'Date unavailable'])
    expect(historyTimeline(history, { ...options, order: 'Oldest', filter: { type: 'all', from: '2025-10-02', query: 'short' } })
      .sections.map(group => group.items)).toEqual([[entries[1]]])
    expect(historyTimeline(history, { ...options, filter: { type: 'all', to: '2025-03-01' } }).sections).toEqual([])
  })

  it('limits automatic paging when duplicates, filters or removals hide successive pages', () => {
    const duplicate: typeof pages[number] = { sections: [{ title: 'Today', items: [video] }] }
    const result = historyTimeline([...pages, duplicate], { ...options, keep: item => item.id === video.id })
    expect(result.emptyPages).toBe(2)
    const byDate = historyTimeline(pages, { ...options, filter: { type: 'all', to: '2020-01-01' } })
    expect(byDate.emptyPages).toBe(2)
    expect(EMPTY_HISTORY_PAGES_LIMIT).toBe(5)
  })
})
