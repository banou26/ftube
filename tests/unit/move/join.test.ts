import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { joinKept } from '../../../src/move/join'
import { preferences } from '../../../src/preferences'

/** A browser's storage: what it keeps are its own keys. */
const storageOf = (items: Record<string, unknown>): Storage => Object.assign(Object.create({
  getItem(this: Record<string, string>, key: string) { return Object.hasOwn(this, key) ? this[key] : null },
  setItem(this: Record<string, string>, key: string, value: string) { this[key] = String(value) },
  removeItem(this: Record<string, string>, key: string) { delete this[key] },
  key(this: Record<string, string>, index: number) { return Object.keys(this)[index] ?? null },
  get length() { return Object.keys(this).length },
}) as Storage, Object.fromEntries(Object.entries(items).map(([key, value]) => [`yt-client:${key}`, typeof value === 'string' ? value : JSON.stringify(value)])))

/** Opens the page of ftube.fkn.app that takes what youtube.fkn.app kept, and answers what is stored after it. */
const move = (old: Record<string, unknown>, here: Record<string, unknown>) => {
  vi.stubGlobal('localStorage', storageOf(old))
  const settings = preferences()
  const items = { ...localStorage } as Record<string, string>
  vi.stubGlobal('localStorage', storageOf(here))
  joinKept({ items, settings })
  return (key: string): any => {
    const stored = localStorage.getItem(`yt-client:${key}`)
    try { return JSON.parse(stored ?? 'null') } catch { return stored }
  }
}

const video = (id: string, updatedAt: number, more = {}) => ({ id, title: `Video ${id}`, updatedAt, ...more })
const ids = (list: { id: string }[]) => list.map(({ id }) => id)
const CHANNEL = (letter: string) => `UC${letter.repeat(22)}`

beforeEach(() => { vi.stubGlobal('window', Object.assign(new EventTarget(), { top: undefined })) })

describe('a browser that was never at ftube.fkn.app', () => {
  it('has everything there as it was, what ties it to an FKN account too, but for the list of videos whose files are still on their way', () => {
    const old = {
      'history': { file: 'f1', account: 'a1', deleted: {}, videos: [video('one', 5)] },
      'settings': { theme: 'light', newer: 'option' },
      'settings-sync': { file: 'f2', values: {}, device: {} },
      'signed-in': '1',
      'places': [['one', 40, 5]],
      'kept': [{ id: 'one', title: 'Video one', bytes: 5, keptAt: 5 }],
    }
    const stored = move(old, {})
    const { kept, ...rest } = old
    for (const [key, value] of Object.entries(rest)) expect(stored(key), key).toEqual(key === 'signed-in' ? 1 : value)
    expect(stored('kept')).toBeNull()
  })
})

describe('a browser that used both addresses', () => {
  const here = { 'line-speed': '5000000' }

  it('has the videos of both histories, the latest first, each as it was watched last', () => {
    const stored = move(
      { history: { deleted: {}, videos: [video('both', 30, { seconds: 90 }), video('old', 10)] } },
      { ...here, history: { deleted: { gone: 25 }, videos: [video('here', 40), video('both', 20, { seconds: 5 })] } },
    )
    expect(ids(stored('history').videos)).toEqual(['here', 'both', 'old'])
    expect(stored('history').videos[1].seconds).toBe(90)
  })

  it('has the groups, the followed channels and the playlists of both', () => {
    const group = (id: string, updatedAt: number) => ({ id, name: `Group ${id}`, emoji: '📁', channels: [{ id: CHANNEL('a'), name: 'A' }], updatedAt })
    const follow = (letter: string, updatedAt: number) => ({ id: CHANNEL(letter), name: letter, updatedAt })
    const entry = (list: string, id: string, place: number) => ({ ...video(`${list} ${id}`, place), place })
    const stored = move({
      'groups': [group('old', 1)],
      'follows': { follows: [follow('a', 1), follow('b', 1)] },
      'playlists': { deleted: {}, lists: [{ id: 'ftube-1', title: 'Old list', updatedAt: 1 }], entries: [entry('ftube-1', 'x', 1), entry('WL', 'y', 2)] },
    }, {
      ...here,
      'groups': [group('here', 2)],
      'follows': { follows: [follow('b', 2), follow('c', 2)] },
      'playlists': { deleted: {}, lists: [], entries: [entry('WL', 'z', 3)] },
    })
    expect(ids(stored('groups')).sort()).toEqual(['here', 'old'])
    expect(ids(stored('follows').follows).sort()).toEqual([CHANNEL('a'), CHANNEL('b'), CHANNEL('c')])
    expect(ids(stored('playlists').lists)).toEqual(['ftube-1'])
    expect(ids(stored('playlists').entries).sort()).toEqual(['WL y', 'WL z', 'ftube-1 x'])
  })

  it('leaves a list to the FKN account that has it, and joins one of the same account', () => {
    const old = { history: { file: 'f1', account: 'a1', deleted: {}, videos: [video('old', 10)] } }
    const ours = (link: object) => ({ ...here, history: { ...link, deleted: {}, videos: [video('here', 20)] } })
    expect(ids(move(old, ours({}))('history').videos)).toEqual(['here'])
    expect(ids(move(old, ours({ file: 'f9', account: 'a9' }))('history').videos)).toEqual(['here'])
    const same = move(old, ours({ file: 'f1', account: 'a1' }))('history')
    expect(ids(same.videos)).toEqual(['here', 'old'])
    expect(same).toMatchObject({ file: 'f1', account: 'a1' })
  })

  it('has the settings of the old address, with what was changed at ftube.fkn.app', () => {
    const old = { 'settings': { theme: 'light', volume: 0.2 }, 'feed-view': { blockedKeywords: ['old'] }, 'dismissed': { videos: ['v1'], channels: [] } }
    const ours = { ...here, 'settings': { volume: 0.7, extensionSeen: true }, 'feed-view': { blockedKeywords: ['here'] }, 'dismissed': { videos: ['v2'], channels: [] } }
    const stored = move(old, ours)
    expect(stored('settings')).toMatchObject({ theme: 'light', volume: 0.7, extensionSeen: true })
    expect(stored('feed-view').blockedKeywords).toEqual(['old', 'here'])
    expect(stored('dismissed').videos).toEqual(['v1', 'v2'])
  })

  it.each(['old', 'here'])('keeps the settings at ftube.fkn.app where the %s ones are of an FKN account', (linked) => {
    const link = { 'settings-sync': { file: 'f1', values: {}, device: {} } }
    const stored = move(
      { settings: { theme: 'light' }, ...(linked === 'old' ? link : {}) },
      { ...here, settings: { theme: 'dark' }, ...(linked === 'here' ? link : {}) },
    )
    expect(stored('settings')).toEqual({ theme: 'dark' })
    expect(stored('settings-sync') !== null).toBe(linked === 'here')
  })

  it('goes on in the videos that either address left, and has the downloads and the dismissed notifications of both', () => {
    const stored = move(
      { 'places': [['both', 40, 1], ['old', 50, 2]], 'downloads': [{ id: 'd1' }], 'dismissed-notifications': ['n1', 'n2'] },
      { ...here, 'places': [['both', 60, 3]], 'dismissed-notifications': ['n2'] },
    )
    expect(stored('places')).toEqual([['old', 50, 2], ['both', 60, 3]])
    expect(stored('downloads')).toEqual([{ id: 'd1' }])
    expect(stored('dismissed-notifications')).toEqual(['n1', 'n2'])
  })

  it('stays signed in to YouTube, but not where ftube.fkn.app has a sign-in of its own or was signed out', () => {
    const old = { 'signed-in': '1', 'auth-source': 'browser', 'channel': '123' }
    expect(move(old, here)('auth-source')).toBe('browser')
    const other = move(old, { ...here, 'signed-in': '1', 'auth-source': 'synced' })
    expect([other('auth-source'), other('channel')]).toEqual(['synced', null])
    expect(move(old, { ...here, 'follow-sign-in': 'off' })('signed-in')).toBeNull()
  })

  it('fails when the browser has no room for a list, so that the old address keeps it', () => {
    vi.stubGlobal('localStorage', storageOf({}))
    const settings = preferences()
    const items = { 'yt-client:history': JSON.stringify({ deleted: {}, videos: [video('old', 10)] }) }
    vi.stubGlobal('localStorage', storageOf(here))
    const { setItem } = localStorage
    Object.defineProperty(localStorage, 'setItem', { value: function (this: Storage, key: string, value: string) {
      if (key === 'yt-client:history') throw new DOMException('full', 'QuotaExceededError')
      setItem.call(this, key, value)
    } })
    expect(() => joinKept({ items, settings })).toThrow('no room')
  })
})
