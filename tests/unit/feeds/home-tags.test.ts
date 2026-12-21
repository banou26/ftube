import type { Group } from '../../../src/groups/store'
import type { HomeTag } from '../../../src/feeds/home-tags'

import { describe, expect, it } from 'vite-plus/test'

import { addTags, homeEdit, homeMatcher, homePreferences, labelForTag, parseHomeTags, suggestedHomeRow } from '../../../src/feeds/home-tags'

const folders: Group[] = [
  { name: 'Studio', id: 'top', emoji: '🎞', updatedAt: 1, channels: [] },
  { name: 'Space news', id: 'child', emoji: '🌌', updatedAt: 2, parentId: 'top', channels: [{ id: 'UC1', name: 'A' }] },
]
const space: HomeTag = { kind: 'keyword', value: 'Space' }
const group: HomeTag = { kind: 'group', value: 'top' }

describe('Home interests', () => {
  it('normalizes whitespace, rejects broken data and keeps exclusions ahead of contradictory interests', () => {
    const prefs = homePreferences({
      tags: [space, { kind: 'keyword', value: '  space ' }, false, { value: 4 }, group, { kind: 'format', value: 'unknown' }],
      excluded: [group, { kind: 'group', value: 'top' }, { kind: 'unknown', value: 'Space' }],
      hiddenTopics: ['Cars', 'Cars ', 'cars', null, 8],
    })
    expect(prefs).toEqual({ tags: [space], excluded: [group], hiddenTopics: ['cars'] })
    expect(addTags(prefs, 'excluded', [space])).toEqual({ tags: [], excluded: [group, space], hiddenTopics: ['cars'] })
    expect(homePreferences(null)).toEqual({ tags: [], excluded: [], hiddenTopics: [] })
  })

  it('supports multiple entries, case-insensitive group names and explicit formats', () => {
    expect(parseHomeTags('keyword', 'Space, ,Solar    System,', folders)).toEqual([space, { kind: 'keyword', value: 'Solar System' }])
    expect(parseHomeTags('group', 'studio,missing', folders)).toEqual([group])
    expect(parseHomeTags('group', 'studio', [...folders, { ...folders[0]!, id: 'duplicate' }])).toEqual([])
    expect(parseHomeTags('format', 'live, shorts, other', [])).toEqual([
      { kind: 'format', value: 'Live' }, { kind: 'format', value: 'Shorts' },
    ])
  })

  it('expands nested groups, responds to renames and never widens an emptied or deleted group', () => {
    const renamed = folders.map(item => ({ ...item, name: 'New' }))
    const video = { title: 'Space', channel: { id: 'UC1' } }
    expect(labelForTag(group, renamed)).toBe('🎞 New')
    expect(homeMatcher([group], [], renamed)(video)).toBe(true)
    expect(homeMatcher([group], [], renamed)({ title: 'Space', collaborators: [{ id: 'UC1' }] })).toBe(true)
    expect(homeMatcher([group], [], folders.slice(0, 1))(video)).toBe(false)
    expect(homeMatcher([group], [], [])(video)).toBe(false)
    expect(homeMatcher([], [group], folders)(video)).toBe(false)
    expect(homeMatcher([], [group], [])(video)).toBe(true)
  })

  it('combines creators, topics and formats without treating a text post or a live stream as a video', () => {
    const pick = homeMatcher([space, { kind: 'channel', value: '@stars' }, { kind: 'format', value: 'Videos' }], [], [])
    const item = { title: 'Deep SPACE', channel: { handle: 'Stars' } }
    expect(pick(item)).toBe(true)
    expect(pick({ ...item, isLive: true })).toBe(false)
    expect(pick({ ...item, title: 'Another topic' })).toBe(false)
    expect(pick({ ...item, channel: { handle: '@space' } })).toBe(false)
    expect(pick(item, true)).toBe(false)
    expect(pick(item, false, true)).toBe(false)
    expect(homeMatcher([{ kind: 'format', value: 'Playlists' }], [], [])(item, false, true)).toBe(true)
    expect(homeMatcher([], [{ kind: 'format', value: 'Shorts' }], [])({ isShort: true })).toBe(false)
  })
})

describe('Home suggestions', () => {
  const labels = [{ label: 'Birds', id: 'birds1' }, { label: 'Sky', id: 'sky1' }]
  const videos = Array.from({ length: 24 }, (_, i) => ({ id: String(i), title: i % 2 ? 'Birds in flight' : 'Sky at night' }))
  it('leaves initial cards in place, requires three titles and caps the row', () => {
    const empty = homePreferences()
    expect(suggestedHomeRow(videos.slice(0, 8), labels, empty, [])).toBeUndefined()
    const row = suggestedHomeRow(videos, labels, empty, [])
    expect(row?.topic).toEqual(labels[0])
    expect(row?.items).toHaveLength(8)
    expect(row?.items[0]?.id).toBe('5')
    expect(suggestedHomeRow(videos, [], empty, [])).toBeUndefined()
    expect(suggestedHomeRow(videos.map(v => ({ ...v, isShort: true })), labels, empty, [])).toBeUndefined()
  })

  it('never offers an excluded, accepted or dismissed topic even if its filter token changes', () => {
    for (const input of [{ tags: [{ kind: 'keyword', value: 'birds' }] },
      { excluded: [{ kind: 'keyword', value: 'Birds' }] }, { hiddenTopics: ['Birds'] }]) {
      const home = homePreferences(input)
      const current = [{ label: 'Birds', id: 'birds2' }, labels[1]!]
      expect(suggestedHomeRow(videos, current, home, [])?.topic.id).toBe('sky1')
      expect(suggestedHomeRow(videos, current, home, ['sky'])).toBeUndefined()
    }
  })
})

describe('the Personalized feed editor beside another tab', () => {
  it('saves what was changed in it on top of what was changed elsewhere meanwhile', () => {
    const tag = (value: string) => ({ kind: 'keyword' as const, value })
    const opened = { tags: [tag('music'), tag('news')], excluded: [], hiddenTopics: ['Gaming'] }
    const now = { tags: [tag('music'), tag('news'), tag('cats')], excluded: [tag('spoilers')], hiddenTopics: ['Gaming', 'Live'] }
    const draft = { tags: [tag('Music'), tag('chess')], excluded: [], hiddenTopics: [] }
    expect(homeEdit(now, opened, draft)).toEqual({
      tags: [tag('Music'), tag('cats'), tag('chess')], excluded: [tag('spoilers')], hiddenTopics: ['live'],
    })
    expect(homeEdit(now, opened, opened)).toEqual(now)
  })

  it('saves tags in the order it shows them', () => {
    const [news, chess, jazz] = ['news', 'chess', 'jazz'].map(value => ({ kind: 'keyword' as const, value }))
    const opened = { tags: [news!, chess!, jazz!], excluded: [], hiddenTopics: [] }
    expect(homeEdit(opened, opened, { ...opened, tags: [chess!, jazz!, news!] }).tags).toEqual([chess, jazz, news])
  })

  it('takes a topic picked in it out of the list where another tab put it meanwhile', () => {
    const jazz = { kind: 'keyword' as const, value: 'Jazz' }
    const empty = { tags: [], excluded: [], hiddenTopics: [] }
    expect(homeEdit({ ...empty, excluded: [jazz], hiddenTopics: ['jazz'] }, empty, { ...empty, tags: [jazz] })).toEqual({ ...empty, tags: [jazz] })
    expect(homeEdit({ ...empty, tags: [jazz] }, empty, { ...empty, excluded: [jazz] })).toEqual({ ...empty, excluded: [jazz] })
  })
})
