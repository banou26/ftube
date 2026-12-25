import type { AccountFile, AccountList, Cloud, ListStore, SyncOutcome } from '../account/sync'

import { useEffect, useState } from 'preact/hooks'

import { accountSync, FKN_BOUND_MS, within } from '../account/sync'
import { startPlatform } from '../engine/platform'
import { HISTORY_FILE, watchedStore } from '../history/watched'
import { FKN_VIDEOS_FILE, fknVideos } from '../offline/fkn-store'
import { PLAYLISTS_FILE, playlistStore } from '../playlists/store'
import { applyPreferences, dropUnsavedPreferences, preferences, subscribePreferences } from '../preferences'
import { createSettingsSync, hasSettingsLink, SETTINGS_LINK } from '../settings-sync'
import {
  deleteBackgroundImage,
  readBackgroundImageBytes,
  saveSyncedBackgroundImage,
  setProtectedBackgroundImageId,
} from '../theme/background-storage'
import { groupStore } from './store'
import { GROUPS_FILE } from './sync'

/**
 * @fkn/lib's account and cloud storage. Imported only once the platform has mounted the broker frame, which the lib
 * adopts as it loads: imported earlier, it would mount a second one that is not the overlay host.
 */
export const fknLib = async () => {
  await startPlatform()
  const [account, fs] = await Promise.all([import('@fkn/lib/account'), import('@fkn/lib/cloud/fs')])
  return { account, fs }
}

export type FknLib = Awaited<ReturnType<typeof fknLib>>

/**
 * `lib`, whether this page is signed in to FKN and whether it has to unlock its storage, or undefined when FKN did not
 * answer. `account.info()` cannot tell: it answers null for a sign out and for any failure alike.
 */
export const readFkn = async (lib: FknLib) => {
  const availability = await lib.fs.availability()
  if (availability === 'unknown') return undefined
  const encryption = availability === 'connected' ? await within(FKN_BOUND_MS, () => lib.fs.encryption(), () => undefined) : undefined
  return { lib, signedIn: availability === 'connected', locked: !!encryption && !encryption.unlocked && encryption.enrolled }
}

export type GroupSyncState = 'loading' | 'unavailable' | 'signed-out' | 'locked' | 'synced' | 'error'

export type GroupSyncStatus = {
  state: GroupSyncState
  settingsState?: GroupSyncState
  syncing: boolean
  lib?: FknLib
}

const REFRESH_MS = 3 * 60_000
const STARTUP_RETRY_DELAYS_MS = [5_000, 15_000] as const
// how long a step waits for the account's ID, which it can do without, and how long once this page knows it
const ID_BOUND_MS = 3_000
const KNOWN_ID_BOUND_MS = 500

const STATE_BY_OUTCOME: Record<SyncOutcome, GroupSyncState> = {
  unknown: 'unavailable',
  'signed-out': 'signed-out',
  locked: 'locked',
  synced: 'synced',
  error: 'error',
}

let status: GroupSyncStatus = { state: 'loading', syncing: false }
const statusListeners = new Set<(next: GroupSyncStatus) => void>()

const setStatus = (patch: Partial<GroupSyncStatus>) => {
  status = { ...status, ...patch }
  for (const listener of statusListeners) listener(status)
}

/** Returns the current live FKN group sync status snapshot. */
export const getGroupSyncStatus = () => status

/** Subscribes to live updates of the FKN group sync status snapshot. */
export const subscribeGroupSyncStatus = (listener: (next: GroupSyncStatus) => void) => {
  statusListeners.add(listener)
  return () => {
    statusListeners.delete(listener)
  }
}

/** React/Preact hook reading the live FKN group sync status and loaded FKN lib handle. */
export const useGroupSyncStatus = () => {
  const [current, setCurrent] = useState(getGroupSyncStatus)
  useEffect(() => {
    setCurrent(getGroupSyncStatus())
    return subscribeGroupSyncStatus(setCurrent)
  }, [])
  return current
}

let started: Promise<{ check: () => Promise<void> }> | undefined

/**
 * Keeps the groups, the watch history, the playlists, the list of videos kept in FKN and the settings in step with the
 * FKN account signed in, from now on. A start that could not load the lib is tried again on the next call; one without
 * navigator.locks never starts.
 */
export const startGroupSync = () => started ??= (() => {
  let bootPreferences: ReturnType<typeof preferences> | undefined
  let bootLinked = false
  try {
    bootPreferences = structuredClone(preferences())
    bootLinked = hasSettingsLink(localStorage)
  } catch {
    // Storage may be restricted; createSettingsSync falls back to reading when ready.
  }
  return fknLib().then(({ account, fs }) => {
    // only a secure context has navigator.locks, and without it two tabs' steps could undo each other's writes
    if (!('locks' in navigator)) throw new Error('groups: no navigator.locks, so no FKN account sync')
    const lib: FknLib = { account, fs }
    setStatus({ lib })

    // FKN can fail to name the account while it is still there, so its ID holds until FKN tells of another account
    let knownId: string | undefined
    let switches = 0
    const accountId = async () => {
      const began = switches
      const info = await within(knownId ? KNOWN_ID_BOUND_MS : ID_BOUND_MS, () => account.info(), () => null)
      if (switches !== began) return undefined
      knownId = info?.id ?? knownId
      return knownId
    }
    let inFlight = 0
    let retryAttempt = 0
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    let trigger = () => {}
    let listed: GroupSyncState = 'loading'
    const failed = new Set<string>()
    const showLists = () => setStatus({ state: failed.size > 0 ? 'error' : listed })

    const onStatus = (outcome: SyncOutcome) => {
      clearTimeout(retryTimer)
      retryTimer = undefined
      if (outcome === 'unknown') {
        if (retryAttempt < STARTUP_RETRY_DELAYS_MS.length) {
          const delay = STARTUP_RETRY_DELAYS_MS[retryAttempt++]!
          retryTimer = setTimeout(trigger, delay)
        }
      } else {
        retryAttempt = 0
      }
      listed = STATE_BY_OUTCOME[outcome]
      showLists()
    }

    // Reuse the account notification and refresh schedule, but let each file
    // sync independently. A settings failure must never block the lists.
    let settings: ReturnType<typeof createSettingsSync> | undefined
    try {
      settings = createSettingsSync({
        fs, accountId, storage: localStorage, read: preferences, apply: applyPreferences, forget: dropUnsavedPreferences,
        // an account's settings, once it signed out before this started, are nothing to measure edits from
        initial: bootLinked && !hasSettingsLink(localStorage) ? undefined : bootPreferences,
        backgroundImages: {
          read: readBackgroundImageBytes,
          save: saveSyncedBackgroundImage,
          remove: deleteBackgroundImage,
          protect: setProtectedBackgroundImageId,
        },
        onStatus: outcome => setStatus({ settingsState: STATE_BY_OUTCOME[outcome] }),
        lock: work => navigator.locks.request('yt-client:settings', work),
      })
      subscribePreferences(settings.edited, settings.followed)
      const { linkChanged } = settings
      window.addEventListener('storage', ({ key }) => { if (key === null || key === SETTINGS_LINK) linkChanged() })
    } catch {
      // Local storage may be unavailable in a restricted or private window.
      setStatus({ settingsState: 'unavailable' })
    }

    const cloud: Cloud = {
      availability: () => fs.availability(),
      account: accountId,
      unlocked: async () => (await fs.encryption()).unlocked,
      read: path => fs.promises.readFile(path).catch((error: unknown) => {
        if (fs.isNotFound(error)) return null
        throw error
      }),
      write: (path, data) => fs.promises.writeFile(path, data),
    }
    const told: ((change?: { switched: boolean }) => void)[] = []
    const onAccountChange = (listener: typeof told[number]) => told.push(listener)
    const groups = accountSync({
      file: GROUPS_FILE, store: groupStore, cloud, onAccountChange, onStatus,
      lock: work => navigator.locks.request('yt-client:groups', work),
    })
    // beside the groups, whose outcome says whether anybody is signed in, these only tell when they failed
    const beside = <List extends AccountList>(name: string, file: AccountFile<List>, store: ListStore<List>) => accountSync({
      file, store, cloud, onAccountChange,
      onStatus: (outcome) => {
        if (outcome === 'error') failed.add(name)
        else failed.delete(name)
        showLists()
      },
      lock: work => navigator.locks.request(name, work),
    })
    const history = beside('yt-client:history', HISTORY_FILE, watchedStore)
    const playlists = beside('yt-client:playlists', PLAYLISTS_FILE, playlistStore)
    const videos = beside('yt-client:kept-fkn', FKN_VIDEOS_FILE, fknVideos)
    void account.onChange((change) => {
      const switched = change?.switched !== false
      if (switched) {
        switches += 1
        knownId = undefined
      }
      for (const listener of told) listener(change)
      settings?.accountChanged(switched)
    })

    const check = () => {
      inFlight += 1
      setStatus({ syncing: true })
      return Promise.all([groups.check(), history.check(), playlists.check(), videos.check(), settings?.check()]).then(() => {}).finally(() => {
        inFlight -= 1
        if (inFlight === 0) setStatus({ syncing: false })
      })
    }
    trigger = () => void check()

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') return trigger()
      // what was watched since the last step, which is no edit to carry over at once
      void history.check()
      void settings?.flush()
    })
    window.addEventListener('pagehide', () => { void settings?.flush() })
    window.addEventListener('focus', trigger)
    window.addEventListener('online', trigger)
    // two windows both in view see each other's edits without either being hidden
    setInterval(() => {
      if (document.visibilityState === 'visible') trigger()
    }, REFRESH_MS)
    trigger()
    return { check }
  })
})().catch((error: unknown) => {
  started = undefined
  setStatus({ state: 'unavailable', syncing: false })
  throw error
})

/** Runs a sync step now, starting the sync first when it has not started. */
export const checkGroups = () => startGroupSync().then(sync => sync.check())

/** Signs FTube out of FKN. Rejects where FKN does not say afterwards that it is out. */
export const signOutOfFkn = async (lib: FknLib) => {
  // the account's lists leave this browser with it, so what is not on the account yet goes there first
  await within(FKN_BOUND_MS, checkGroups, () => {})
  await within(FKN_BOUND_MS, () => lib.account.logout())
  if (await within(FKN_BOUND_MS, () => lib.fs.availability()) !== 'disconnected') throw new Error('FKN is still signed in')
}
