import type { VideoCardData } from '../../../src/components/video-card'

import { describe, expect, it } from 'vite-plus/test'

import { DEFAULT_FEED_VIEW_SETTINGS } from '../../../src/feeds/settings'
import { subscriptionDayLabel, subscriptionSections } from '../../../src/subscriptions/timeline'

const now = new Date(2026, 0, 1, 0, 30).getTime()
const channel = { id: 'a', name: 'Studio A' }
const other = { id: 'b', name: 'Studio B' }
const video = (id: string, publishedText?: string, options?: Partial<VideoCardData>) =>
  ({ id, title: 'Video ' + id, channel, publishedText, ...options })
const post = (id: string, publishedText?: string) => ({ id, text: 'Post ' + id, author: channel, publishedText })
const pages = [
  {
    items: [video('one', '12 minutes ago'), video('live', undefined, { isLive: true, channel: other })],
    posts: [post('one', 'il y a 1 h'), { ...post('poll', '2 日前'), poll: { choices: [{ text: 'Guitar' }] } }],
  },
  {
    items: [video('one', '12 minutes ago'), video('clip', '1 day ago', { isShort: true })],
    posts: [post('one', 'il y a 1 h'), { ...post('image', 'unknown'), attachedImage: 'image.jpg', author: other }],
  },
]

type Options = Parameters<typeof subscriptionSections>[1]
const options: Options = {
  settings: DEFAULT_FEED_VIEW_SETTINGS, type: 'All', order: 'Mixed', dates: {}, query: '', timeline: false, now, seed: 42,
}
const view = (changes: Partial<Options> = {}) => subscriptionSections(pages, { ...options, ...changes })
const keys = (changes: Partial<Options> = {}) => view(changes).sections.flatMap(section => section.entries.map(item => item.key))

describe('subscription updates', () => {
  it('mixes pages without conflating equal post and video IDs or duplicating continuations', () => {
    expect(keys()).toEqual(['video:one', 'post:one', 'video:live', 'post:poll', 'video:clip', 'post:image'])
    const first = subscriptionSections(pages.slice(0, 1), { ...options, order: 'Shuffle' })
    const shuffled = keys({ order: 'Shuffle' })
    expect(shuffled.slice(0, 4)).toEqual(first.sections[0]?.entries.map(item => item.key))
    expect(keys({ order: 'Shuffle' })).toEqual(shuffled)
    expect(keys({ type: 'Videos' })).toEqual(['video:one'])
    expect(keys({ type: 'Live' })).toEqual(['video:live'])
    expect(keys({ type: 'Shorts' })).toEqual(['video:clip'])
    expect(keys({ type: 'Posts' })).toEqual(['post:one', 'post:poll', 'post:image'])
    expect(keys({ query: ' GUITAR ' })).toEqual(['post:poll'])
    expect(keys({ query: 'studio b' })).toEqual(['video:live', 'post:image'])
  })

  it('orders local days across New Year, groups unknown dates last and localizes headings', () => {
    const { sections } = view({ timeline: true })
    expect(sections.map(section => section.day)).toEqual(['2026-01-01', '2025-12-31', '2025-12-30', undefined])
    expect(sections[0]?.estimated).toBe(true)
    expect(sections.at(-1)?.estimated).toBe(false)
    expect(subscriptionDayLabel(sections[0]?.day, now, 'en')).toBe('Today')
    expect(subscriptionDayLabel(sections[1]?.day, now, 'en')).toBe('Yesterday')
    expect(subscriptionDayLabel(sections[1]?.day, now, 'fr')).toBe('Hier')
    expect(subscriptionDayLabel(undefined, now)).toBe('Date unavailable')
    expect(keys({ order: 'Oldest' })).toEqual(['post:poll', 'video:clip', 'post:one', 'video:one', 'video:live', 'post:image'])
    expect(keys({ timeline: true, order: 'Newest' })).toEqual(['video:one', 'post:one', 'video:clip', 'post:poll', 'video:live', 'post:image'])
  })

  it('applies inclusive local bounds and excludes unknown dates when a range is set', () => {
    expect(keys({ dates: { from: '2025-12-31', to: '2025-12-31' } })).toEqual(['post:one', 'video:clip'])
    expect(keys({ dates: { from: '2026-01-01' } })).toEqual(['video:one'])
    expect(view({ dates: { from: '2026-01-01', to: '2025-12-31' } }).invalidRange).toBe(true)
    const exact = subscriptionSections([{ items: [video('dated', '2025-12-31')] }], { ...options, timeline: true })
    expect(exact.sections[0]).toMatchObject({ day: '2025-12-31', estimated: false })
  })

  it('applies scoped Groups, Home exclusions and content blocks to posts as well as videos', () => {
    expect(keys({ channelIds: new Set(['b']), hideLive: true })).toEqual(['post:image'])
    expect(keys({ channelIds: new Set() })).toEqual([])
    expect(keys({ matches: (item, isPost) => isPost === true && item.title === 'Post one' })).toEqual(['post:one'])
    const settings = { ...DEFAULT_FEED_VIEW_SETTINGS, blockedKeywords: ['guitar'], blockedChannels: ['Studio B'] }
    expect(keys({ settings, hideShorts: true })).toEqual(['video:one', 'post:one'])
    const dismissed = { channels: new Set(['a']), videos: new Set<string>() }
    expect(keys({ dismissed })).toEqual(['video:live', 'post:image'])
    const attached = [
      { ...post('a'), attachedVideo: video('muted', undefined, { channel: other }) },
      { ...post('b'), attachedVideo: video('short', undefined, { isShort: true }) },
    ]
    expect(subscriptionSections([{ items: [], posts: attached }], { ...options, hideShorts: true, settings }).sections).toEqual([])
  })

  it('counts filtered and duplicate-only pages for the automatic paging limit', () => {
    const first = { items: [video('first')] }
    const repeated = [first, first, { items: [], posts: [post('hidden')] }, { items: [], posts: null }]
    expect(subscriptionSections(repeated, { ...options, type: 'Videos' }).emptyPages).toBe(3)
    expect(subscriptionSections(repeated, { ...options, type: 'Posts' }).emptyPages).toBe(1)
    expect(subscriptionSections(repeated, { ...options, type: 'Live' })).toMatchObject({ emptyPages: 4, filteredOut: true })
  })
})
