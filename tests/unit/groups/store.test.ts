import { describe, expect, it, vi } from 'vite-plus/test'

import { storageFull } from '../../../src/account/kept'
import {
  createGroupStore,
  DEFAULT_EMOJI,
  directSubgroups,
  FOLLOWS_KEY,
  GROUPS_KEY,
  GROUPS_SYNC_KEY,
  groupAncestors,
  groupChannelsWithDescendants,
  groupEdit,
  groupTreeOrder,
  isDescendant,
} from '../../../src/groups/store'
import { LAST_UPLOADS_KEYS } from '../../../src/groups/last-uploads'

const ALPHA = { id: 'UCaaaaaaaaaaaaaaaaaaaaaa', name: 'Alpha', avatar: 'https://yt3.ggpht.com/alpha' }
const BETA = { id: 'UCbbbbbbbbbbbbbbbbbbbbbb', name: 'Beta' }

const memoryStorage = (initial: Record<string, string> = {}) => {
  const data = new Map(Object.entries(initial))
  return {
    data,
    storage: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => {
        data.set(key, value)
      },
      removeItem: (key: string) => {
        data.delete(key)
      },
      clear: () => data.clear(),
      key: (index: number) => [...data.keys()][index] ?? null,
      get length() {
        return data.size
      },
    } satisfies Storage,
  }
}

const storageEvent = (key: string | null) => Object.assign(new Event('storage'), { key })

describe('group store', () => {
  it('keeps the newest uploads of the followed channels for the next visit, and none of a channel no longer followed', () => {
    const { data, storage } = memoryStorage()
    const store = createGroupStore(storage)
    const upload = (index: number) => ({
      id: `video${index}`, title: `Video ${index}`, description: 'x'.repeat(5_000), durationSeconds: 90, publishedAt: new Date(Date.UTC(2026, 0, index)).toISOString(),
    })
    store.setFollows([ALPHA, BETA], true)
    store.keepLastUploads('subscriptions', [{ [ALPHA.id]: { videos: Array.from({ length: 70 }, (_, index) => upload(100 - index)) }, [BETA.id]: { videos: [upload(1)] } }])
    const kept = createGroupStore(storage).lastUploads('subscriptions')
    expect(kept[ALPHA.id]?.videos.map(({ id }) => id)).toEqual(Array.from({ length: 60 }, (_, index) => `video${100 - index}`))
    expect(kept[ALPHA.id]?.videos[0]).toEqual({ ...upload(100), description: 'x'.repeat(300) })
    // asked, and without a video among the newest
    expect(kept[BETA.id]).toEqual({ videos: [] })

    store.setFollows([ALPHA], false)
    expect(store.lastUploads('subscriptions')).toEqual({ [BETA.id]: { videos: [] } })
    // a sign out of FKN takes the account's channels out
    store.settle({ groups: [], follows: [], deleted: {} })
    expect(data.has(LAST_UPLOADS_KEYS.subscriptions)).toBe(false)

    for (const broken of ['{', '[1]', 'null', '{"a":7}', '{"a":{"videos":[{"id":5}]}}']) {
      data.set(LAST_UPLOADS_KEYS.subscriptions, broken)
      expect(store.lastUploads('subscriptions')).toEqual({})
    }
  })

  it('keeps as many uploads of each group on Home, and none of a channel that is neither in a group any more nor followed', () => {
    const { data, storage } = memoryStorage()
    const store = createGroupStore(storage)
    const uploads = (name: string, year: number) => ({ videos: Array.from({ length: 40 }, (_, index) => ({
      id: `${name}${index}`, title: name, publishedAt: new Date(Date.UTC(year, 0, 100 - index)).toISOString(),
    })) })
    const busy = store.createGroup({ name: 'Busy', channels: [ALPHA] })
    const both = store.createGroup({ name: 'Both', channels: [ALPHA, BETA] })
    // the quiet group's are all older
    store.keepLastUploads('home', [{ [ALPHA.id]: uploads('busy', 2026) }, { [BETA.id]: uploads('quiet', 2020) }])
    const kept = store.lastUploads('home')
    expect([kept[ALPHA.id]?.videos.length, kept[BETA.id]?.videos.length]).toEqual([30, 30])
    expect(store.lastUploads('subscriptions')).toEqual({})

    store.setChannel(busy.id, ALPHA, false)
    expect(Object.keys(store.lastUploads('home'))).toEqual([ALPHA.id, BETA.id])
    store.setChannel(both.id, ALPHA, false)
    expect(Object.keys(store.lastUploads('home'))).toEqual([BETA.id])
    store.setFollows([BETA], true)
    store.deleteGroup(both.id)
    expect(Object.keys(store.lastUploads('home'))).toEqual([BETA.id])
    store.setFollows([BETA], false)
    expect(data.has(LAST_UPLOADS_KEYS.home)).toBe(false)
  })

  it('keeps what it writes, and a new store over the same storage reads it back', () => {
    const { storage } = memoryStorage()
    const store = createGroupStore(storage)
    const group = store.createGroup({ name: '  Tech  ', emoji: '💻', channels: [ALPHA] })
    store.setChannel(group.id, BETA, true)
    store.updateGroup(group.id, { name: 'Tech and science' })

    const expected = [{ id: group.id, name: 'Tech and science', emoji: '💻', channels: [ALPHA, BETA], updatedAt: expect.any(Number) }]
    expect(store.getGroups()).toEqual(expected)
    expect(createGroupStore(storage).getGroups()).toEqual(expected)

    store.setChannel(group.id, ALPHA, false)
    expect(store.getGroups()[0]?.channels).toEqual([BETA])
    store.deleteGroup(group.id)
    expect(createGroupStore(storage).getGroups()).toEqual([])
  })

  it('gives a new group its own id and a default icon', () => {
    const store = createGroupStore(memoryStorage().storage)
    const first = store.createGroup({ name: 'One' })
    const second = store.createGroup({ name: 'Two' })
    expect(first.id).not.toBe(second.id)
    expect(first.emoji).toBe(DEFAULT_EMOJI)
    expect(() => store.createGroup({ name: '   ' })).toThrow()
    expect(store.getGroups().map(group => group.name)).toEqual(['One', 'Two'])
  })

  it('reads storage that is not JSON as no groups', () => {
    const store = createGroupStore(memoryStorage({ [GROUPS_KEY]: '{not json' }).storage)
    expect(store.getGroups()).toEqual([])
  })

  it('drops each bad group or channel alone and keeps the rest', () => {
    const stored = [
      { id: 'kept', name: 'Kept', emoji: '🎵', channels: [
        ALPHA,
        { id: '@handle', name: 'Not a channel id' },
        { id: 'UCcccccccccccccccccccccc' },
        { ...BETA, avatar: 'javascript:alert(1)' },
        ALPHA,
        'nonsense',
      ] },
      { id: 'kept', name: 'Same id again' },
      { id: 'no-name', name: '' },
      { name: 'No id' },
      { id: 'no-channels', name: 'No channels', channels: 'many' },
      null,
      42,
    ]
    const store = createGroupStore(memoryStorage({ [GROUPS_KEY]: JSON.stringify(stored) }).storage)
    expect(store.getGroups()).toEqual([
      { id: 'kept', name: 'Kept', emoji: '🎵', channels: [ALPHA, BETA], updatedAt: 0 },
      { id: 'no-channels', name: 'No channels', emoji: DEFAULT_EMOJI, channels: [], updatedAt: 0 },
    ])
    expect(createGroupStore(memoryStorage({ [GROUPS_KEY]: '{"groups":[]}' }).storage).getGroups()).toEqual([])
  })

  it('tells subscribers about every change until they leave', () => {
    const store = createGroupStore(memoryStorage().storage)
    const seen: string[][] = []
    const leave = store.subscribe(() => { seen.push(store.getGroups().map(group => group.name)) })
    const group = store.createGroup({ name: 'One' })
    store.updateGroup(group.id, { name: 'Uno' })
    leave()
    store.deleteGroup(group.id)
    expect(seen).toEqual([['One'], ['Uno']])
  })

  it('follows a change another tab made', () => {
    const { storage, data } = memoryStorage()
    const events = new EventTarget()
    const store = createGroupStore(storage, events)
    const seen: string[][] = []
    store.subscribe(() => { seen.push(store.getGroups().map(group => group.name)) })

    data.set(GROUPS_KEY, JSON.stringify([{ id: 'other', name: 'From the other tab', channels: [BETA] }]))
    events.dispatchEvent(storageEvent('yt-client:settings'))
    expect(seen).toEqual([])
    events.dispatchEvent(storageEvent(GROUPS_KEY))
    expect(store.getGroups()).toEqual([{ id: 'other', name: 'From the other tab', emoji: DEFAULT_EMOJI, channels: [BETA], updatedAt: 0 }])

    data.clear()
    events.dispatchEvent(storageEvent(null))
    expect(seen).toEqual([['From the other tab'], []])
  })

  it('keeps working in memory when storage refuses a write, and says it no longer persists', async () => {
    const { storage } = memoryStorage()
    storage.setItem = () => {
      throw new Error('QuotaExceededError')
    }
    const store = createGroupStore(storage)
    expect(store.persists()).toBe(true)
    expect(await Promise.race([storageFull.then(() => 'full'), 'room'])).toBe('room')
    store.createGroup({ name: 'Unsaved' })
    expect(store.getGroups().map(group => group.name)).toEqual(['Unsaved'])
    await storageFull
    expect(store.persists()).toBe(false)
    expect(createGroupStore().persists()).toBe(false)
  })

  it('stamps every edit later than the copy it replaces, even on a clock running behind', () => {
    vi.useFakeTimers({ now: 1_000 })
    try {
      const store = createGroupStore(memoryStorage().storage)
      const group = store.createGroup({ name: 'One' })
      expect(group.updatedAt).toBe(1_000)
      store.updateGroup(group.id, { name: 'Uno' })
      store.setChannel(group.id, ALPHA, true)
      expect(store.getGroups()[0]?.updatedAt).toBe(1_002)
      vi.setSystemTime(10)
      store.updateGroup(group.id, { emoji: '🎵' })
      expect(store.getGroups()[0]?.updatedAt).toBe(1_003)
    } finally {
      vi.useRealTimers()
    }
  })

  it('records when each group was deleted, and only edits tell the sync', () => {
    const { storage, data } = memoryStorage()
    const store = createGroupStore(storage)
    let edits = 0
    store.onEdit(() => {
      edits += 1
    })
    const group = store.createGroup({ name: 'Gone' })
    store.deleteGroup(group.id)
    store.deleteGroup('not-a-group')
    expect(edits).toBe(2)
    expect(Object.keys(JSON.parse(data.get(GROUPS_SYNC_KEY) ?? '{}').deleted)).toEqual([group.id])
    expect(store.snapshot().deleted[group.id]).toBeGreaterThan(group.updatedAt)

    store.settle({ groups: [], follows: [], file: 'account-file', deleted: {} })
    expect(edits).toBe(2)
    expect(createGroupStore(storage).snapshot()).toEqual({ groups: [], follows: [], file: 'account-file', deleted: {} })
  })

  it('follows channels and drops them, for a new store and another tab too, each as an edit to sync', () => {
    const { storage } = memoryStorage()
    const events = new EventTarget()
    const store = createGroupStore(storage)
    const otherTab = createGroupStore(storage, events)
    let edits = 0
    store.onEdit(() => { edits += 1 })
    // as a page has it: more fields than a follow keeps, and no picture
    store.setFollows([ALPHA, { ...BETA, avatar: null, handle: '@beta' } as never, { id: 'no-channel', name: 'x' }], true)
    const followed = [{ ...ALPHA, updatedAt: expect.any(Number) }, { ...BETA, updatedAt: expect.any(Number) }]
    expect(store.getFollows()).toEqual(followed)
    expect(createGroupStore(storage).getFollows()).toEqual(followed)
    events.dispatchEvent(storageEvent(FOLLOWS_KEY))
    expect(otherTab.getFollows()).toEqual(followed)

    otherTab.setFollows([ALPHA], false)
    store.setFollows([BETA], false)
    expect(store.getFollows()).toEqual([])
    expect(Object.keys(store.snapshot().deleted)).toEqual([ALPHA.id, BETA.id])
    expect(edits).toBe(2)
  })

  it('keeps the pictures YouTube shows for channels that have none, together and not as an edit', async () => {
    const { storage } = memoryStorage()
    const store = createGroupStore(storage)
    const GAMMA = { id: 'UCcccccccccccccccccccccc', name: 'Gamma' }
    store.setFollows([ALPHA, BETA], true)
    store.createGroup({ name: 'Some', channels: [BETA, GAMMA] })
    const before = store.snapshot()
    let edits = 0
    let changes = 0
    store.onEdit(() => { edits += 1 })
    store.subscribe(() => { changes += 1 })
    store.seePicture(ALPHA.id, 'https://yt3.ggpht.com/other=s68-c')
    store.seePicture('UCdddddddddddddddddddddd', 'https://yt3.ggpht.com/nobody=s68-c')
    await Promise.resolve()
    expect(changes).toBe(0)

    // a card's, and that of the channel's own page
    store.seePicture(BETA.id, 'https://yt3.ggpht.com/beta=s68-c-k-c0x00ffffff-no-rj')
    store.seePicture(GAMMA.id, 'https://yt3.googleusercontent.com/gamma=s900-c-k-c0x00ffffff-no-rj')
    await Promise.resolve()
    expect([changes, edits]).toEqual([1, 0])
    const beta = 'https://yt3.ggpht.com/beta=s176-c-k-c0x00ffffff-no-rj'
    expect(createGroupStore(storage).snapshot()).toEqual({
      ...before,
      follows: [before.follows[0], { ...before.follows[1], avatar: beta }],
      groups: [{ ...before.groups[0], channels: [{ ...BETA, avatar: beta }, { ...GAMMA, avatar: 'https://yt3.googleusercontent.com/gamma=s176-c-k-c0x00ffffff-no-rj' }] }],
    })
  })

  it('reads no follows of an account that a build without follows took out of the browser', () => {
    const { storage, data } = memoryStorage()
    const store = createGroupStore(storage)
    store.setFollows([ALPHA], true)
    store.settle({ ...store.snapshot(), file: 'account-file' })
    expect(createGroupStore(storage).getFollows()).toHaveLength(1)

    data.set(GROUPS_KEY, '[]')
    data.set(GROUPS_SYNC_KEY, '{"deleted":{}}')
    expect(createGroupStore(storage).snapshot()).toEqual({ groups: [], follows: [], deleted: {} })
    // the browser's own list has no account file to miss
    store.settle({ groups: [], follows: [], deleted: {} })
    store.setFollows([BETA], true)
    expect(createGroupStore(storage).getFollows()).toHaveLength(1)
  })

  it('never shows another tab an empty list while it saves which account the follows are of', () => {
    const { storage } = memoryStorage()
    const store = createGroupStore(storage)
    store.setFollows([ALPHA], true)
    const seen: number[] = []
    const { setItem } = storage
    storage.setItem = (key, value) => {
      setItem(key, value)
      seen.push(createGroupStore(storage).getFollows().length)
    }
    store.settle({ ...store.snapshot(), file: 'account-file' })
    expect(seen).toEqual([1, 1, 1])
  })

  it('nests folders, prevents cycles, aggregates descendant channels, and promotes children on delete', () => {
    const store = createGroupStore(memoryStorage().storage)
    const root = store.createGroup({ name: 'Tech', channels: [ALPHA] })
    const child = store.createGroup({ name: 'Programming', parentId: root.id, channels: [BETA] })
    const grand = store.createGroup({ name: 'Systems', parentId: child.id, channels: [ALPHA] })

    expect(groupTreeOrder(store.getGroups()).map(node => [node.group.name, node.depth, node.hasChildren])).toEqual([
      ['Tech', 0, true],
      ['Programming', 1, true],
      ['Systems', 2, false],
    ])
    expect(groupAncestors(store.getGroups(), grand.id).map(group => group.name)).toEqual(['Tech', 'Programming'])
    expect(directSubgroups(store.getGroups(), root.id).map(group => group.name)).toEqual(['Programming'])
    expect(groupChannelsWithDescendants(store.getGroups(), root.id)).toEqual([ALPHA, BETA])
    expect(isDescendant(store.getGroups(), grand.id, root.id)).toBe(true)
    expect(isDescendant(store.getGroups(), root.id, grand.id)).toBe(false)

    // reparenting a folder under its own descendant is rejected (moves to root rather than creating a cycle)
    store.updateGroup(root.id, { parentId: grand.id })
    expect(store.getGroups().find(group => group.id === root.id)?.parentId).toBeUndefined()

    // deleting a parent promotes direct subfolders up one level rather than orphaning or deleting them
    store.deleteGroup(child.id)
    const remaining = store.getGroups()
    expect(remaining.find(group => group.id === grand.id)?.parentId).toBe(root.id)
    expect(directSubgroups(remaining, root.id).map(group => group.name)).toEqual(['Systems'])
  })

  it('lifts orphaned or cyclic stored parentIds safely to top level', () => {
    const stored = [
      { id: 'a', name: 'A', parentId: 'b', channels: [ALPHA] },
      { id: 'b', name: 'B', parentId: 'a', channels: [BETA] },
      { id: 'orphan', name: 'Orphan', parentId: 'missing', channels: [] },
    ]
    const store = createGroupStore(memoryStorage({ [GROUPS_KEY]: JSON.stringify(stored) }).storage)
    const tree = groupTreeOrder(store.getGroups())
    expect(tree.map(node => [node.group.id, node.depth])).toEqual([
      ['a', 0],
      ['b', 0],
      ['orphan', 0],
    ])
  })

  it('restores a deleted group, re-parents its children, and clears its tombstone cleanly', () => {
    const store = createGroupStore(memoryStorage().storage)
    const root = store.createGroup({ name: 'Gaming', emoji: '🎮', channels: [ALPHA] })
    const child = store.createGroup({ name: 'Trailers', emoji: '🎬', parentId: root.id, channels: [BETA] })
    const childIds = directSubgroups(store.getGroups(), root.id).map(group => group.id)
    const deletedAtBefore = root.updatedAt

    store.deleteGroup(root.id)
    expect(store.getGroups().find(group => group.id === root.id)).toBeUndefined()
    expect(store.getGroups().find(group => group.id === child.id)?.parentId).toBeUndefined()
    expect(store.snapshot().deleted[root.id]).toBeDefined()

    const tombstoneTime = store.snapshot().deleted[root.id]!
    store.restoreGroup(root, childIds)

    const restored = store.getGroups().find(group => group.id === root.id)
    expect(restored).toBeDefined()
    expect(restored?.name).toBe('Gaming')
    expect(restored?.channels).toEqual([ALPHA])
    expect(restored?.updatedAt).toBeGreaterThan(tombstoneTime)
    expect(restored?.updatedAt).toBeGreaterThan(deletedAtBefore)
    expect(store.getGroups().find(group => group.id === child.id)?.parentId).toBe(root.id)
    expect(store.snapshot().deleted[root.id]).toBeUndefined()
  })
})

describe('groups in two open tabs', () => {
  const GAMMA = { id: 'UCcccccccccccccccccccccc', name: 'Gamma' }

  it('keep an edit made in the other tab, even before hearing of it', () => {
    const { storage } = memoryStorage()
    const a = createGroupStore(storage)
    const tech = a.createGroup({ name: 'Tech', channels: [ALPHA] })
    const b = createGroupStore(storage)
    a.setChannel(tech.id, BETA, true)
    a.createGroup({ name: 'Music' })
    b.setChannel(tech.id, GAMMA, true)
    b.updateGroup(tech.id, { name: 'Science' })
    expect(createGroupStore(storage).getGroups().map(({ name, channels }) => [name, channels.map(channel => channel.name)]))
      .toEqual([['Science', ['Alpha', 'Beta', 'Gamma']], ['Music', []]])
    expect(b.getGroups()).toHaveLength(2)

    a.deleteGroup(tech.id)
    b.updateGroup(tech.id, { name: 'Back again' })
    expect(createGroupStore(storage).getGroups().map(({ name }) => name)).toEqual(['Music'])
  })

  it('save from a dialog only what was changed in it, and undo only that', () => {
    const { storage } = memoryStorage()
    const a = createGroupStore(storage)
    const opened = a.createGroup({ name: 'Tech', emoji: '💻', channels: [ALPHA] })
    const b = createGroupStore(storage)
    b.setChannel(opened.id, BETA, true)
    b.updateGroup(opened.id, { name: 'Technology' })

    // the dialog still shows Tech with Alpha alone, and the person adds Gamma and removes Alpha
    const draft = { name: 'Tech', emoji: '💻', channels: [GAMMA] }
    a.updateGroup(opened.id, groupEdit(opened, draft))
    const names = () => createGroupStore(storage).getGroups().map(({ name, channels }) => [name, channels.map(channel => channel.name)])
    expect(names()).toEqual([['Technology', ['Beta', 'Gamma']]])

    a.updateGroup(opened.id, groupEdit(draft, opened))
    expect(names()).toEqual([['Technology', ['Beta', 'Alpha']]])
  })

  it('stay when the browser fails a read in the middle of an edit', () => {
    const { storage } = memoryStorage()
    const store = createGroupStore(storage)
    const tech = store.createGroup({ name: 'Tech', channels: [ALPHA] })
    store.createGroup({ name: 'Music' })
    const getItem = vi.spyOn(storage, 'getItem').mockImplementation(() => { throw new Error('SecurityError') })
    store.setChannel(tech.id, BETA, true)
    getItem.mockRestore()
    store.createGroup({ name: 'News' })
    expect(createGroupStore(storage).getGroups().map(({ name, channels }) => [name, channels.length])).toEqual([['Tech', 2], ['Music', 0], ['News', 0]])
  })

  it('come back from a deletion with what another tab added before it', () => {
    const { storage } = memoryStorage()
    const a = createGroupStore(storage)
    const music = a.createGroup({ name: 'Music', channels: [ALPHA] })
    createGroupStore(storage).setChannel(music.id, BETA, true)
    a.restoreGroup(a.deleteGroup(music.id)!)
    expect(a.getGroups().map(({ name, channels }) => [name, channels.map(channel => channel.name)])).toEqual([['Music', ['Alpha', 'Beta']]])
  })
})
