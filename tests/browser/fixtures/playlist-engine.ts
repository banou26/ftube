import type { SourcePlaylist, SourcePlaylistItem, SourceVideo } from '../../../src/sources/types'

export type PlaylistScenario = {
  signedOut?: boolean
  emptyLibrary?: boolean
  holdSession?: boolean
  /** The playlists can be deleted, and YouTube's answer to that waits for `delete-answered`. */
  holdDelete?: boolean
  failRemove?: string
  missingAddedSlot?: boolean
  hiddenUnavailable?: number
  /** What the head of every playlist says instead. */
  head?: Partial<Record<keyof SourcePlaylist, unknown>>
}

export type PlaylistCalls = {
  reads: string[]
  library: string[]
  adds: { list: string, ids: string[] }[]
  removes: { list: string, slots: string[] }[]
  moves: { list: string, slot: string, after?: string }[]
}

const video = (id: string, title: string, durationSeconds?: number): SourceVideo => ({
  id, title, durationSeconds, badges: [], channel: { id: 'UCsample', name: 'Sample studio' },
})

export type PlaylistFixture = {
  calls: PlaylistCalls
  entries: Record<string, SourcePlaylistItem[]>
  viewer: { handle: string }
}

const fixture = () => {
  const river = video('river000001', 'The river', 60)
  return [
    river,
    { ...video('city0000002', 'City', 120), publishedText: 'Streamed 2 days ago' },
    { ...video('short000003', 'River short', 30), isShort: true },
    river,
    video('river000005', 'River', 90),
  ].map((entry, i) => ({ setVideoId: `s${i + 1}`, video: entry }))
}

/** Local playlist reads and exact-slot edits for the real guide, route, cache and Undo controls. */
export const startLocalEngine = async () => {
  const scenario = (window as unknown as { playlistScenario?: PlaylistScenario }).playlistScenario ?? {}
  const signedIn = !scenario.signedOut
  const calls: PlaylistCalls = { reads: [], library: [], adds: [], removes: [], moves: [] }
  const entries: Record<string, SourcePlaylistItem[]> = {
    'PL-demo': fixture(),
    'PL-readonly': fixture().map(item => ({ video: item.video })),
    'PL-paged': [
      ...fixture(),
      ...Array.from({ length: 19 }, (_, i) => ({
        setVideoId: `extra-${i}`, video: video(`extra-${i}`, `Interlude ${i}`, 60),
      })),
      { setVideoId: 'stable-late', video: video('river000001', 'The river', 60) },
      { setVideoId: 'live', video: { ...video('livestream1', 'Last result'), isLive: true } },
    ],
    'PL-makers': [
      {
        video: {
          ...video('shared00001', 'A shared song', 60), viewCount: '3.2M', publishedText: '2 weeks ago',
          byline: [{ text: 'Sample studio' }, { text: 'and Copper Kettle' }],
        },
      },
      { video: { ...video('shared00002', 'A long evening', 60), byline: [{ text: 'Sample studio' }, { text: 'and The Travelling Orchestra of the Northern Harbour' }] } },
    ],
    'PL-shorts': ['short000008', 'short000009'].map(id => ({ video: { ...video(id, 'A Short'), isShort: true } })),
    WL: [],
    LL: [],
  }
  const viewer = { signedIn, name: 'Viewer', handle: '@viewer', accounts: [] }
  Object.assign(window, { playlistFixture: { calls, entries, viewer } })
  const ready = scenario.holdSession
    ? new Promise<void>(resolve => document.addEventListener('viewer-ready', () => resolve(), { once: true }))
    : Promise.resolve()
  const catalog = new Map(Object.values(entries).flat().map(entry => [entry.video.id, entry.video]))
  let next = 0
  const list = (id: string) => entries[id] ??= []
  const playlist = async (id: string, cursor?: string) => {
    calls.reads.push(id + (cursor ?? ''))
    const rows = list(id)
    const items = rows.map((item, index) => ({ ...item, index: index + 1 }))
    const paged = id === 'PL-paged' && rows.length > 24
    return {
      playlist: {
        id, title: 'Field notes', videoCountText: `${rows.length + (scenario.hiddenUnavailable ?? 0)} videos`, viewCountText: '2,031 views',
        description: 'An anthology of short films.', channel: { id: 'UCcreator', name: 'Creator' },
        isEditable: signedIn && id !== 'PL-readonly' && id !== 'LL', canReorder: true, canDelete: scenario.holdDelete,
        ...scenario.head,
      },
      items: paged ? cursor ? items.slice(23) : items.slice(0, 24) : items,
      cursor: paged && !cursor ? 'next' : undefined,
    }
  }
  const playlists = async (cursor?: string) => {
    calls.library.push(cursor ?? 'first')
    const pinned = [{ id: 'WL', title: 'Watch later' }, { id: 'LL', title: 'Liked videos' }]
    const saved = Array.from({ length: 8 }, (_, i) => ({ id: `PL-${i}`, title: `Saved list ${i}` }))
    if (scenario.emptyLibrary) return { items: pinned }
    return cursor
      ? { items: [saved[7], { id: 'PL-final', title: 'Last saved list' }] }
      : { items: [...pinned, ...saved], cursor: 'more' }
  }
  return {
    signedIn,
    close() {},
    api: {
      session: async () => { await ready; return { ...viewer } },
      subscribedChannels: async () => [],
      unseenNotificationCount: async () => 0,
      warmPlayback: async () => null,
      prefetchPlayback: async () => null,
      openPlayback: async () => new Promise(() => {}),
      closePlayback: async () => null,
      watch: async (id: string) => ({
        id, title: 'Queued video', related: [], relatedChips: [], chapters: [], cardTeasers: [], hashtags: [], commentsHidden: true,
      }),
      playlist,
      playlists,
      addToPlaylist: async (id: string, ids: string[]) => {
        calls.adds.push({ list: id, ids })
        let first: string | undefined
        for (const videoId of ids) {
          const slot = `added-${++next}`
          first ??= slot
          list(id).push({ setVideoId: slot, video: catalog.get(videoId) ?? video(videoId, 'Added video', 110) })
        }
        return { id, title: 'Field notes', addedSetVideoId: scenario.missingAddedSlot ? undefined : first }
      },
      removeFromPlaylist: async (id: string, slots: string[]) => {
        calls.removes.push({ list: id, slots })
        entries[id] = list(id).filter(entry => !entry.setVideoId || entry.setVideoId === scenario.failRemove || !slots.includes(entry.setVideoId))
        return { id, title: 'Field notes' }
      },
      deletePlaylist: async (id: string) => {
        await new Promise(resolve => document.addEventListener('delete-answered', resolve, { once: true }))
        return id
      },
      movePlaylistItem: async (id: string, slot: string, after?: string) => {
        calls.moves.push({ list: id, slot, after })
        const rows = list(id)
        const index = rows.findIndex(row => row.setVideoId === slot)
        if (index < 0) throw new Error('Missing slot')
        const [item] = rows.splice(index, 1)
        const destination = after ? rows.findIndex(row => row.setVideoId === after) + 1 : 0
        rows.splice(destination, 0, item!)
        return { id, title: 'Field notes' }
      },
    },
  }
}
