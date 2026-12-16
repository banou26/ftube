import type { MissedSource } from '../../../src/feeds/missed'
import { describe, expect, it } from 'vite-plus/test'

import { missedItems } from '../../../src/feeds/missed'
import { DEFAULT_FEED_VIEW_SETTINGS as defaults } from '../../../src/feeds/settings'

const now = Date.parse('2026-12-16T04:00:00Z')
const hour = 3_600_000
const owner = { id: 'UCown', name: 'The creator', handle: '@creator' }
const other = { id: 'UCother', name: 'Another creator' }
const video = { id: 'partial', title: 'New upload', channel: owner, publishedText: '2 hours ago', progressPercent: 35 }
const post = { id: 'post', text: 'An update', author: owner, publishedText: '45 minutes ago' }
const dismissed = { videos: new Set(['dismissed']), channels: new Set(['UCignored']) }
const home: Extract<MissedSource, { kind: 'home' }> = {
  kind: 'home', videos: [], excluded: [{ id: 'grid' }], visits: {}, groups: [],
}
const channel: Extract<MissedSource, { kind: 'channel' }> = {
  kind: 'channel', channel: owner, shelves: [], previousVisit: now - 3 * hour, featuredId: 'feature',
}
const ids = (source: MissedSource, settings = defaults, hideShorts = false) =>
  missedItems(source, settings, hideShorts, dismissed, now).map(item => item.kind === 'video' ? item.video.id : item.post.id)

describe('In case you missed it', () => {
  it('uses recency for unknown progress and lets a confirmed watch win over duplicate rows', () => {
    expect(ids({ ...home, videos: [
      video, video,
      { ...video, id: 'unknown', progressPercent: null, publishedText: 'il y a 1 h' },
      { ...video, id: 'watched', progressPercent: undefined },
      { ...video, id: 'watched', progressPercent: 90 },
      { ...video, id: 'old', publishedText: '8 days ago' },
      { ...video, id: 'undated', publishedText: undefined },
      { ...video, id: 'scheduled', isUpcoming: true },
      { ...video, id: 'future', publishedAt: new Date(now + hour).toISOString() },
      { ...video, id: 'live', isLive: true },
      { ...video, id: 'grid' }, { ...video, id: 'dismissed' },
    ] })).toEqual(['unknown', 'partial'])
  })

  it('applies visit times per creator and caps one page at twelve recent unique items', () => {
    const source = {
      ...home, visits: { UCown: now - hour },
      videos: [video, ...Array.from({ length: 30 }, (_, n) => ({ ...video, id: String(n), channel: other }))],
    }
    expect(ids(source)).toEqual(Array.from({ length: 12 }, (_, n) => String(n)))
  })

  it('mixes only this creator’s newer posts and uploads and excludes the featured video', () => {
    const source = {
      ...channel, shelves: [
        { uploads: true, posts: [post, { ...post, author: other, id: 'foreign' }], videos: [
          video, { ...video, id: 'feature' }, { ...video, id: 'guest', channel: other },
          { ...video, id: 'own', channel: null }, { ...video, id: 'complete', progressPercent: 100 },
          { ...video, id: 'uncertain', channel: null, byline: [{ text: 'Guest' }] },
        ] },
        { videos: [{ ...video, id: 'unattributed', channel: null }], posts: [
          post, { ...post, id: 'previous', publishedText: '5 hours ago' }, { ...post, id: 'unverified', author: null },
        ] },
      ],
    }
    expect(ids(source)).toEqual(['post', 'partial', 'own'])
    expect(ids(source, { ...defaults, blockedChannels: ['@creator'] })).toEqual([])
    expect(ids(source, { ...defaults, blockedKeywords: ['update'] })).toEqual(['partial', 'own'])
  })

  it('respects hidden Shorts, group exclusions, blocked creators and dismissed post attachments', () => {
    const source = { ...home, videos: [
      video, { ...video, id: 'short', isShort: true },
      { ...video, id: 'blocked', channel: { ...other, id: 'UCignored' } },
      { ...video, id: 'guest', collaborators: [other] },
    ] }
    expect(ids(source, { ...defaults, blockedChannels: [other.id] }, true)).toEqual(['partial'])
    expect(ids(source, { ...defaults, hide: { ...defaults.hide, homeShorts: true } })).toEqual(['partial', 'guest'])
    const excluded = { ...defaults, home: { ...defaults.home, excluded: [{ kind: 'group' as const, value: 'muted' }] } }
    expect(ids({ ...source, groups: [{ id: 'muted', name: 'Muted', emoji: '', channels: [owner], updatedAt: now }] }, excluded)).toEqual([])
    const onlyChannel = { ...channel, shelves: [{ videos: [video], posts: [{ ...post, attachedVideo: { ...video, id: 'dismissed' } }] }] }
    expect(ids(onlyChannel, excluded)).toEqual(['partial'])
  })

  it('filters out blocked poll text and Shorts inside an otherwise eligible post', () => {
    const posts = [
      { ...post, poll: { choices: [{ text: 'Spoiler' }] } },
      { ...post, id: 'attachment', attachedVideo: { ...video, isShort: true } },
    ]
    const source = { ...channel, shelves: [{ videos: [], posts }] }
    expect(ids(source)).toEqual(['post', 'attachment'])
    expect(ids(source, { ...defaults, blockedKeywords: ['spoiler'] }, true)).toEqual([])
  })
})
