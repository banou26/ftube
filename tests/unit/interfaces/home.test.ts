import type { SourceHomeFeed, SourceVideo, Source } from '../../../src/sources/types'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { dismissVideo, restoreDismissedPreferences } from '../../../src/components/dismissed-videos'
import { noteAccount } from '../../../src/engine/signed-in'
import { defaultFeedViewSettings } from '../../../src/feeds/settings'
import { recommendationOrder } from '../../../src/feeds/recommendations'
import { realm } from '../../../src/frame/realm'
import { groupStore } from '../../../src/groups/store'
import { availableHome, createHomeReader, homeVideos } from '../../../src/interfaces/home'

const active = vi.hoisted(() => vi.fn<() => Pick<Source, 'home' | 'videoTitles'> | undefined>())
const source = () => ({ home: vi.fn<Source['home']>(), videoTitles: vi.fn<Source['videoTitles']>() })
vi.mock('../../../src/engine/client', () => ({ activeHomeReader: active }))

const item = (id: string, overrides: Partial<SourceVideo> = {}): SourceVideo =>
  ({ id, title: id, badges: [], ...overrides })
const page = (items: SourceVideo[]): SourceHomeFeed => ({ items, chips: [], shorts: [] })

beforeEach(() => {
  active.mockReset()
  noteAccount(true)
})

afterEach(() => {
  noteAccount()
  realm.signedOut = false
  restoreDismissedPreferences({})
  vi.unstubAllGlobals()
})

describe('Home inside a chosen interface', () => {
  it('does not authorize a stored sign-in or a session that has ended', () => {
    noteAccount()
    vi.stubGlobal('localStorage', { getItem: () => '1' })
    const engine = source()
    active.mockReturnValue(engine)
    expect(availableHome()).toBeUndefined()
    noteAccount(true)
    expect(availableHome()).toBe(engine)
    realm.signedOut = true
    expect(availableHome()).toBeUndefined()
    realm.signedOut = false
    active.mockReturnValue(undefined)
    expect(availableHome()).toBeUndefined()
  })

  it('uses the Home filters on ordinary cards, news and shelf Shorts without adding group uploads', () => {
    const settings = defaultFeedViewSettings()
    settings.blockedChannels = ['Blocked creator']
    settings.blockedKeywords = ['cooking']
    settings.home.excluded = [{ kind: 'group', value: 'group' }, { kind: 'keyword', value: 'cycling' }]
    const blocked = { id: 'blocked', name: 'Blocked creator' }
    const member = { id: 'member', name: 'Group member' }
    const groups = [{ id: 'group', name: 'Personal', channels: [member], emoji: '', updatedAt: 0 }]
    const dismissed = { videos: new Set(['ignored']), channels: new Set(['hidden']) }
    const news = item('news')
    const feed = page([
      item('watched', { progressPercent: 100 }), item('first'), item('cycling'),
      item('ignored'), item('cooking'), item('outside', { channel: member }), news,
    ])
    feed.shorts = [item('short'), item('hidden', { channel: { id: 'hidden', name: 'Hidden' } }),
      item('blocked', { channel: blocked }), item('cycling-short'), item('group-short', { channel: member })]
    feed.newsShelves = [{ title: 'News', videos: [news, item('cooking'), item('ignored')] }]
    const visible = () => homeVideos(feed, settings, false, dismissed, groups, recommendationOrder())
    settings.hide.homeNews = true
    expect(visible().map(v => v.id)).toEqual(['first', 'watched', 'short'])
    expect(visible().at(-1)?.isShort).toBe(true)
    expect(feed.shorts[0]?.isShort).toBeUndefined()
    settings.hide.homeNews = false
    settings.hide.watched = true
    settings.hide.homeShorts = true
    expect(visible().map(v => v.id)).toEqual(['first', 'news'])
  })

  it.each(['account', 'engine', 'dismissal', 'closed'])('drops a late page after a change to %s', async change => {
    const controller = new AbortController()
    const pending = Promise.withResolvers<SourceHomeFeed>()
    const home = vi.fn<Source['home']>().mockReturnValue(pending.promise)
    active.mockReturnValue({ ...source(), home })
    const changed = vi.fn()
    const reader = createHomeReader(availableHome(), defaultFeedViewSettings(), false, controller.signal, changed)!
    expect(home).not.toHaveBeenCalled()
    const answer = reader.read('page')
    expect(home).toHaveBeenCalledWith(undefined, 'page', 'interface')
    if (change === 'engine') active.mockReturnValue(source())
    if (change === 'account') noteAccount(false)
    if (change === 'dismissal') dismissVideo('dismissed')
    if (change === 'closed') controller.abort()
    expect(reader.current()).toBe(false)
    pending.resolve(page([item('private')]))
    await expect(answer).rejects.toThrow('Home changed')
    await expect(reader.read()).rejects.toThrow('Home unavailable')
    expect(home).toHaveBeenCalledOnce()
    if (change === 'dismissal') expect(changed).toHaveBeenCalledOnce()
    controller.abort()
    changed.mockClear()
    dismissVideo('after')
    expect(changed).not.toHaveBeenCalled()
  })

  it('does not move consent to another connection while the prompt is open', () => {
    active.mockReturnValue(source())
    const offer = availableHome()
    active.mockReturnValue(source())
    const reader = createHomeReader(offer, defaultFeedViewSettings(), false, new AbortController().signal, vi.fn())
    expect(reader).toBeUndefined()
  })

  it('keeps Home on ordinary group sync and revokes only for changed channel exclusions', () => {
    const engine = source()
    active.mockReturnValue(engine)
    const settings = defaultFeedViewSettings()
    settings.home.excluded = [{ kind: 'group', value: 'muted' }]
    const controller = new AbortController()
    const initial = groupStore.snapshot()
    const group = { id: 'muted', name: 'Muted', emoji: '', channels: [], updatedAt: 1 }
    const unrelated = { ...group, id: 'unrelated', name: 'Other' }
    groupStore.settle({ ...initial, groups: [group] })
    const reader = createHomeReader(engine, settings, false, controller.signal, vi.fn())!
    try {
      groupStore.settle({ ...initial, groups: [structuredClone(group)] })
      expect(reader.current()).toBe(true)
      groupStore.settle({ ...initial, groups: [group, { ...unrelated, channels: [{ id: 'x', name: 'Different' }] }] })
      expect(reader.current()).toBe(true)
      groupStore.settle({ ...initial, groups: [group, { ...unrelated, parentId: group.id, channels: [{ id: 'x', name: 'Different' }] }] })
      expect(reader.current()).toBe(false)
    } finally {
      controller.abort()
      groupStore.settle(initial)
    }
  })

  it('filters the displayed title after one language lookup per page', async () => {
    vi.stubGlobal('navigator', { language: 'fr' })
    const engine = source()
    const initial = page([item('one'), item('two'), item('member', { isMembersOnly: true })])
    initial.shorts = [item('short')]
    engine.home.mockResolvedValue(initial)
    engine.videoTitles.mockResolvedValue([
      { id: 'one', title: 'Le train' }, { id: 'two', title: 'Recette' }, { id: 'short', title: 'Recette en une minute' },
    ])
    active.mockReturnValue(engine)
    const settings = defaultFeedViewSettings()
    settings.blockedKeywords = ['recette']
    const controller = new AbortController()
    try {
      const reader = createHomeReader(engine, settings, false, controller.signal, vi.fn())!
      const result = await reader.read()
      expect(result.items.filter(item => !item.isMembersOnly).map(item => item.title)).toEqual(['Le train'])
      expect(engine.videoTitles).toHaveBeenCalledOnce()
      expect(engine.videoTitles).toHaveBeenCalledWith(['one', 'two', 'short'])
      expect(initial.items[0]?.title).toBe('one')
    } finally {
      controller.abort()
    }
  })
})
