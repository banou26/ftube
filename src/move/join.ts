import type { AccountFile, AccountList, ListStore } from '../account/sync'
import type { preferences } from '../preferences'

import { AUTH_SOURCE_KEY, AUTH_USER_KEY, CHANNEL_KEY, FOLLOW_KEY, SIGNED_IN_KEY } from '../engine/signed-in'
import { createGroupStore } from '../groups/store'
import { GROUPS_FILE } from '../groups/sync'
import { createWatchedStore, HISTORY_FILE } from '../history/watched'
import { createFknVideos, FKN_VIDEOS_FILE } from '../offline/fkn-store'
import { KEPT_KEY } from '../offline/store'
import { createPlaylistStore, PLAYLISTS_FILE } from '../playlists/store'
import { applyPreferences, preferences as readPreferences } from '../preferences'
import { joinPreferences, SETTINGS_LINK } from '../settings-sync'

/** What FTube's old address kept in this browser: its localStorage, and the settings in it as the app there reads them. */
export type Kept = { items: Record<string, string>, settings: ReturnType<typeof preferences> }

/** Lists that no account has, by what tells one entry from another. Their own modules would bring half of the app along. */
const LISTS: Record<string, (entry: never) => string> = {
  'yt-client:places': ([videoId]: [string]) => videoId,
  'yt-client:downloads': ({ id }: { id: string }) => id,
  'yt-client:dismissed-notifications': (id: string) => id,
}

const entriesOf = (list: string | null | undefined): never[] => {
  try {
    const entries: unknown = JSON.parse(list ?? '[]')
    return Array.isArray(entries) ? entries as never[] : []
  } catch {
    return []
  }
}

/** Puts what the old address kept into this one's localStorage, with what is here already. */
export const joinKept = ({ items, settings }: Kept) => {
  // a browser that was never here gets all of it as it was, what ties it to an FKN account too
  if (!Object.keys(localStorage).some(key => key.startsWith('yt-client:'))) {
    // the kept videos come with their files
    for (const [key, value] of Object.entries(items)) if (key !== KEPT_KEY) localStorage.setItem(key, value)
    return
  }

  if (!(SETTINGS_LINK in items) && localStorage.getItem(SETTINGS_LINK) === null) applyPreferences(joinPreferences(settings, readPreferences()))
  if (localStorage.getItem(SIGNED_IN_KEY) === null && localStorage.getItem(FOLLOW_KEY) !== 'off') {
    for (const key of [SIGNED_IN_KEY, AUTH_SOURCE_KEY, CHANNEL_KEY, AUTH_USER_KEY]) if (key in items) localStorage.setItem(key, items[key]!)
  }

  for (const [key, idOf] of Object.entries(LISTS)) {
    const ours = entriesOf(localStorage.getItem(key))
    const here = new Set(ours.map(idOf))
    const more = entriesOf(items[key]).filter(entry => !here.has(idOf(entry)))
    if (more.length > 0) localStorage.setItem(key, JSON.stringify([...more, ...ours]))
  }

  const old = { getItem: (key: string) => items[key] ?? null } as Storage
  /** Joins a list as the FKN account does those of two devices. One that an account has comes from there. */
  const join = <List extends AccountList>(create: (storage: Storage) => ListStore<List>, { merge }: AccountFile<List>) => {
    const theirs = create(old).snapshot()
    const store = create(localStorage)
    const ours = store.snapshot()
    if (theirs.file && theirs.file !== ours.file) return
    store.settle({ ...ours, ...merge(theirs, ours) })
    if (!store.persists()) throw new Error('This browser has no room for it')
  }
  join(createGroupStore, GROUPS_FILE)
  join(createWatchedStore, HISTORY_FILE)
  join(createPlaylistStore, PLAYLISTS_FILE)
  join(createFknVideos, FKN_VIDEOS_FILE)
}
