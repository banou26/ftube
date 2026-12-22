import type { AccountLink, Deleted } from '../account/kept'
import type { AccountFile } from '../account/sync'
import type { Watched } from '../history/watched'

import { useEffect, useRef } from 'preact/hooks'

import { browserStorage, coerceLink, createKept, isCount, isText, stamp } from '../account/kept'
import { GZIPPED, mergeById, mergeDeleted } from '../account/sync'
import { usesAccount } from '../engine/signed-in'
import { coerceWatched } from '../history/watched'
import { WATCH_LATER_ID } from '../player/watch-later'

/** A video as a playlist keeps it, enough to draw its row without asking YouTube. */
export type SavedVideo = Omit<Watched, 'seconds' | 'wasLive' | 'updatedAt'>

type Playlist = { id: string, title: string, description?: string, updatedAt: number }

/**
 * A video in a playlist, which has it once: `id` is `<playlist> <video>`. `place` orders the playlist, so that a video
 * that moves changes alone.
 */
type Entry = SavedVideo & { place: number, updatedAt: number }

type Playlists = AccountLink & { lists: Playlist[], entries: Entry[] }

export const PLAYLISTS_KEY = 'yt-client:playlists'

/** What the ids of FTube's own playlists start with, and none of YouTube's does. */
const OWN_ID = 'ftube-'

/** 5,000 videos take a megabyte, a fifth of what Safari lets a site keep. The watch history takes as much. */
const MOST_ENTRIES = 5_000
/** A removal matters while another browser may still have the video. */
const KEPT_DELETIONS = 5_000

const WATCH_LATER: Playlist = { id: WATCH_LATER_ID, title: 'Watch later', updatedAt: 0 }

const keyOf = (list: string, video: string) => `${list} ${video}`
const listOf = ({ id }: Entry) => id.slice(0, id.indexOf(' '))
const videoOf = ({ id }: Entry) => id.slice(id.indexOf(' ') + 1)

const coerceList = (value: unknown): Playlist | undefined => {
  const { id, title, description, updatedAt } = (value ?? {}) as Record<string, unknown>
  if (!isText(id) || !isText(title) || !isCount(updatedAt)) return undefined
  return { id, title, ...(isText(description) ? { description } : {}), updatedAt }
}

const coerceEntry = (value: unknown): Entry | undefined => {
  const video = coerceWatched(value)
  const { place } = (value ?? {}) as Record<string, unknown>
  return video && video.id.includes(' ') && typeof place === 'number' && Number.isFinite(place) ? { ...video, place } : undefined
}

const coerce = (value: unknown): Omit<Playlists, 'file' | 'account'> => {
  const { lists, entries } = (value ?? {}) as Record<string, unknown>
  return {
    lists: Array.isArray(lists) ? lists.flatMap(list => coerceList(list) ?? []) : [],
    entries: Array.isArray(entries) ? entries.flatMap(entry => coerceEntry(entry) ?? []) : [],
    deleted: coerceLink(value).deleted,
  }
}

const latestDeleted = (deleted: Deleted): Deleted =>
  Object.fromEntries(Object.entries(deleted).sort(([, a], [, b]) => b - a).slice(0, KEPT_DELETIONS))

/** The account's playlists. */
export const PLAYLISTS_FILE: AccountFile<Omit<Playlists, 'file' | 'account'>> = {
  path: 'playlists/v1/playlists.json.gz',
  none: { lists: [], entries: [], deleted: {} },
  parse: coerce,
  merge: (theirs, ours) => {
    const deleted = latestDeleted(mergeDeleted(theirs.deleted, ours.deleted))
    const lists = mergeById(theirs.lists, ours.lists, deleted)
    // a deleted playlist takes its videos along, also one added to it on another device meanwhile
    const known = new Set([WATCH_LATER_ID, ...lists.map(({ id }) => id)])
    return { lists, entries: mergeById(theirs.entries, ours.entries, deleted).filter(entry => known.has(listOf(entry))), deleted }
  },
  ...GZIPPED,
}

/** The playlists of FTube's own, Watch later among them, kept in this browser or on the FKN account it is signed in to. */
export const createPlaylistStore = (storage?: Storage, events?: EventTarget) => {
  const { get, latest, save, edit, onEdit, subscribe, persists, snapshot } = createKept<Playlists>({
    keys: [PLAYLISTS_KEY],
    read: ([stored]) => ({ ...coerceLink(stored), ...coerce(stored) }),
    write: playlists => [playlists],
  }, storage, events)

  // what was taken out of a playlist on this page, for an Undo that brings it back by its id
  const taken = new Map<string, SavedVideo>()

  const entriesOf = (list: string) =>
    get().entries.filter(entry => listOf(entry) === list).sort((a, b) => a.place - b.place || a.updatedAt - b.updatedAt)

  const find = (id: string) => {
    const list = id === WATCH_LATER_ID ? WATCH_LATER : get().lists.find(one => one.id === id)
    if (!list) return undefined
    const entries = entriesOf(id)
    return {
      ...list,
      videos: entries.map((entry): SavedVideo => ({ ...entry, id: videoOf(entry) })),
      changedAt: Math.max(list.updatedAt, ...entries.map(({ updatedAt }) => updatedAt)),
    }
  }

  return {
    /** Every playlist but Watch later, the one last changed first. */
    all: () => get().lists.map(({ id }) => find(id)!).sort((a, b) => b.changedAt - a.changedAt),
    find,
    /** What any playlist knows of a video. */
    video: (id: string): SavedVideo | undefined => {
      const entry = get().entries.find(one => videoOf(one) === id)
      return entry ? { ...entry, id } : taken.get(id)
    },
    create: (title: string, description?: string) => {
      const id = `${OWN_ID}${crypto.randomUUID()}`
      edit({ lists: [...latest().lists, { id, title, ...(description ? { description } : {}), updatedAt: stamp() }] })
      return id
    },
    change: (id: string, change: { title?: string, description?: string }) =>
      edit({ lists: latest().lists.map(list => list.id === id ? { ...list, ...change, updatedAt: stamp(list.updatedAt) } : list) }),
    remove: (id: string) => {
      const { lists, entries, deleted } = latest()
      const gone = lists.find(list => list.id === id)
      if (!gone) return
      edit({
        lists: lists.filter(list => list !== gone),
        entries: entries.filter(entry => listOf(entry) !== id),
        deleted: { ...deleted, [id]: stamp(gone.updatedAt) },
      })
    },
    /** Puts videos at the end of a playlist. One that is in it stays where it is. */
    add: (list: string, videos: readonly SavedVideo[]) => {
      const { entries, deleted } = latest()
      const own = entriesOf(list)
      const last = own.at(-1)?.place ?? 0
      const added = videos
        .filter(({ id }) => !own.some(entry => videoOf(entry) === id))
        .map(({ title, channel, durationSeconds, isShort, id: video }, index): Entry => {
          const id = keyOf(list, video)
          return { id, title, channel, durationSeconds, isShort, place: last + 1 + index, updatedAt: stamp(deleted[id]) }
        })
      if (entries.length + added.length > MOST_ENTRIES) throw new Error('Your playlists are full')
      if (added.length > 0) edit({ entries: [...entries, ...added] })
    },
    /** Takes videos out of a playlist. */
    take: (list: string, videos: readonly string[]) => {
      const { entries, deleted } = latest()
      const gone = entriesOf(list).filter(entry => videos.includes(videoOf(entry)))
      if (gone.length === 0) return
      for (const entry of gone) taken.set(videoOf(entry), { ...entry, id: videoOf(entry) })
      edit({
        entries: entries.filter(entry => !gone.includes(entry)),
        deleted: { ...deleted, ...Object.fromEntries(gone.map(({ id, updatedAt }) => [id, stamp(updatedAt)])) },
      })
    },
    /** Puts a video behind `after` in its playlist, or first. */
    move: (list: string, video: string, after?: string) => {
      const { entries } = latest()
      const own = entriesOf(list)
      const moved = own.find(entry => videoOf(entry) === video)
      if (!moved) return
      const others = own.filter(entry => entry !== moved)
      const index = after === undefined ? 0 : others.findIndex(entry => videoOf(entry) === after) + 1
      const [before, next] = [others[index - 1]?.place, others[index]?.place]
      const place = before === undefined ? (next ?? 1) - 1 : next === undefined ? before + 1 : (before + next) / 2
      // between two neighbours without a number left in between, the whole playlist is counted anew
      const places = place === before || place === next
        ? new Map(others.toSpliced(index, 0, moved).map((entry, at) => [entry, at]))
        : new Map([[moved, place]])
      edit({ entries: entries.map((entry) => {
        const place = places.get(entry)
        return place === undefined || place === entry.place ? entry : { ...entry, place, updatedAt: stamp(entry.updatedAt) }
      }) })
    },
    subscribe,
    persists,
    snapshot,
    settle: save,
    onEdit,
  }
}

export type PlaylistStore = ReturnType<typeof createPlaylistStore>

export const playlistStore = typeof window === 'undefined'
  ? createPlaylistStore()
  : createPlaylistStore(browserStorage(), window)

/** Runs `refresh` after every change of FTube's own playlists, also one from another tab or device, while `own` ones are shown. */
export const usePlaylistChanges = (own: boolean, refresh: () => void) => {
  const latest = useRef(refresh)
  latest.current = refresh
  useEffect(() => own ? playlistStore.subscribe(() => latest.current()) : undefined, [own])
}

/** Whether a playlist is one of FTube's own. Watch later is, while nobody is signed in to YouTube. */
export const isOwnPlaylist = (id: string) => id.startsWith(OWN_ID) || (id === WATCH_LATER_ID && !usesAccount())
