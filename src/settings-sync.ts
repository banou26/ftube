import type { FknLib } from './groups/sync-live'

import { FKN_BOUND_MS, within, type GroupSyncOutcome } from './groups/sync'
import { playerProfileDraft } from './player/control-profiles'
import { defaultPreferences, type preferences } from './preferences'

type Preferences = ReturnType<typeof preferences>
type SettingsFile = { file: string, values: Preferences }
type Link = SettingsFile & { device: Preferences }
type Cloud = Pick<FknLib['fs'], 'availability' | 'encryption' | 'readFileSealed' | 'isNotFound' | 'isConflict'> & {
  promises: { writeFile: (path: string, text: string, options: { ifUpdatedAt: string | null }) => Promise<void> }
}

/** Private, end-to-end encrypted file in this app's FKN storage. */
export const SETTINGS_PATH = 'settings/v1/settings.json'
const LINK = 'yt-client:settings-sync'
const PENDING = 'yt-client:settings-sync-base'
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

const valid = (value: unknown): value is Preferences => record(value)
  && record(value.settings) && record(value.feed) && record(value.chat) && record(value.party)
  && Array.isArray(value.icons) && record(value.search) && record(value.downloads)

const parse = (text: string): SettingsFile => {
  const data: unknown = JSON.parse(text)
  if (!record(data) || typeof data.file !== 'string' || !data.file || !valid(data.values)) {
    throw new Error('Invalid FTube settings file')
  }
  return { file: data.file, values: data.values }
}

// Preserve required schema fields stripped by older builds while leaving
// optional fields (which are absent from the serialized default schema) removable.
const preserveMissingRequired = (remote: unknown, current: unknown, schema: unknown): unknown => {
  if (!record(remote) || !record(current) || !record(schema)) return remote
  const next: Record<string, unknown> = { ...remote }
  for (const key of Object.keys(schema)) {
    if (!Object.hasOwn(remote, key)) {
      if (Object.hasOwn(current, key)) next[key] = current[key]
    } else if (Object.hasOwn(current, key)) {
      next[key] = preserveMissingRequired(remote[key], current[key], schema[key])
    }
  }
  return next
}

// Exclude unknown future keys from the stored merge base if this build does
// not retain them locally, so the next sync never deletes them remotely.
const keepKnownKeys = (values: unknown, after: unknown, prev: unknown): unknown => {
  if (!record(values) || (!record(after) && !record(prev))) return values
  const afterRec = record(after) ? after : undefined
  const prevRec = record(prev) ? prev : undefined
  const next: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(values)) {
    const inAfter = afterRec ? Object.hasOwn(afterRec, key) : false
    const inPrev = prevRec ? Object.hasOwn(prevRec, key) : false
    if (!inAfter && !inPrev) continue
    next[key] = keepKnownKeys(value, afterRec?.[key], prevRec?.[key])
  }
  return next
}

// Replay just the changes since the last successful read. Lists (including
// ordered player controls) are one choice. Resetting an optional field removes it.
const merge = (remote: unknown, base: unknown, current: unknown): unknown => {
  if (same(base, current)) return remote
  if (!record(remote) || !record(base) || !record(current)) return current
  const next = { ...remote }
  for (const key of new Set([...Object.keys(base), ...Object.keys(current)])) {
    if (same(base[key], current[key])) continue
    if (!Object.hasOwn(current, key)) delete next[key]
    else next[key] = merge(remote[key], base[key], current[key])
  }
  return next
}

// A switch changes which profile owns the flat player fields. Merge concurrent edits
// by profile ID first so a change to the old setup cannot leak into the new one.
const byProfile = (settings: Preferences['settings']) => {
  const { playerProfiles: { activeId, items }, ...active } = playerProfileDraft(settings)
  return {
    activeId,
    items: Object.fromEntries(items.map(({ id, name, snapshot }) =>
      [`profile:${id}`, { id, name, snapshot: snapshot ?? active }] as const)),
  }
}

const mergePreferences = (remote: Preferences, base: Preferences, current: Preferences): Preferences => {
  const values = merge(remote, base, current) as Preferences
  if (same(base.settings, current.settings) || same(base.settings, remote.settings)) return values
  const profiles = base.settings.playerProfiles
  if (same(profiles, current.settings.playerProfiles) && same(profiles, remote.settings.playerProfiles)) return values
  const merged = merge(byProfile(remote.settings), byProfile(base.settings), byProfile(current.settings)) as ReturnType<typeof byProfile>
  const items = Object.values(merged.items)
  const active = items.find(item => item.id === merged.activeId) ?? items[0]!
  const draft = playerProfileDraft({ ...active.snapshot, playerProfiles: { activeId: active.id, items } })
  return { ...values, settings: { ...values.settings, ...draft } }
}

/**
 * Reconcile only the selected FTube stores. A random file ID separates accounts
 * without retaining account details. The device copy comes back on sign-out.
 */
export const createSettingsSync = ({ fs, storage, read, apply, lock, onStatus, initial, defaults }: {
  fs: Cloud
  onStatus?: (outcome: GroupSyncOutcome) => void
  storage: Storage
  read: () => Preferences
  apply: (values: Preferences) => void
  lock: (work: () => Promise<void>) => Promise<void>
  initial?: Preferences
  defaults?: Preferences
}) => {
  const snapshot = (values: Preferences = read()): Preferences => JSON.parse(JSON.stringify(values))
  const schema = snapshot(defaults ?? defaultPreferences())

  const readLink = (): Link | undefined => {
    const saved = storage.getItem(LINK)
    if (!saved) return undefined
    const device: unknown = JSON.parse(saved).device
    if (!valid(device)) throw new Error('Invalid FTube device preferences')
    return { ...parse(saved), device }
  }

  const readLinkSafe = (): Link | undefined => {
    try {
      return readLink()
    } catch {
      return undefined
    }
  }

  const readPending = (): Preferences | undefined => {
    try {
      const saved = storage.getItem(PENDING)
      if (!saved) return undefined
      const parsed: unknown = JSON.parse(saved)
      return valid(parsed) ? parsed : undefined
    } catch {
      return undefined
    }
  }

  let linked = readLink()
  let before = (!linked && readPending()) || snapshot(initial)
  const persistPending = () => {
    if (linked || readLinkSafe()) return
    try {
      if (!storage.getItem(PENDING)) storage.setItem(PENDING, JSON.stringify(before))
    } catch {
      // Ignore storage quota or sandbox restrictions.
    }
  }
  const clearPending = () => {
    try {
      storage.removeItem(PENDING)
    } catch {
      // Ignore storage access errors.
    }
  }

  let generation = 0
  let applying = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const restore = (values: Preferences) => {
    applying = true
    try {
      // Stores may mutate nested arrays. Keep both the merge base and the
      // pre-login copy independent of the objects handed to the UI.
      apply(structuredClone(values))
      before = snapshot()
    } finally {
      applying = false
    }
  }

  const detach = () => {
    linked = readLinkSafe() ?? linked
    if (!linked) return
    restore(linked.device)
    linked = undefined
    storage.removeItem(LINK)
    clearPending()
  }

  const step = async (): Promise<GroupSyncOutcome | undefined> => {
    const started = generation
    const current = () => started === generation
    const available = await within(FKN_BOUND_MS, fs.availability)
    if (!current()) return
    linked = readLink()
    if (available === 'unknown') {
      if (!linked) persistPending()
      return 'unknown'
    }
    if (available === 'disconnected') {
      detach()
      before = snapshot()
      clearPending()
      return 'signed-out'
    }
    const { unlocked } = await within(FKN_BOUND_MS, fs.encryption)
    if (!current()) return
    if (!unlocked) {
      if (!linked) persistPending()
      return 'locked'
    }

    for (let attempt = 0; attempt < 3; attempt++) {
      const data = await within(FKN_BOUND_MS, () => fs.readFileSealed(SETTINGS_PATH)).catch((error: unknown) => {
        if (fs.isNotFound(error)) return null
        throw error
      })
      if (!current()) return
      const remote = data && parse(new TextDecoder().decode(data.data))
      linked = readLink()
      if (linked && linked.file !== remote?.file) detach()

      const local = snapshot()
      const device = linked?.device ?? local
      const file = remote?.file ?? crypto.randomUUID()
      const compatibleRemote = remote ? preserveMissingRequired(remote.values, local, schema) as Preferences : undefined
      const values = compatibleRemote ? mergePreferences(compatibleRemote, linked?.values ?? before, local) : local
      if (!same(values, remote?.values)) {
        // The stamp comes from the same sealed read. A competing write makes us
        // reread and merge again, including edits made while the write waited.
        if (data && !data.updatedAt) throw new Error('Missing FKN file version')
        try {
          await within(FKN_BOUND_MS, () => fs.promises.writeFile(SETTINGS_PATH,
            JSON.stringify({ file, values }), { ifUpdatedAt: data?.updatedAt ?? null }))
        } catch (error) {
          if (!current()) return
          if (fs.isConflict(error) && attempt < 2) continue
          throw error
        }
      }
      if (!current()) return
      const latest = snapshot()
      restore(mergePreferences(values, local, latest))
      const baseValues = keepKnownKeys(values, before, local) as Preferences
      const next = { file, device, values: baseValues }
      if (!same(next, linked)) storage.setItem(LINK, JSON.stringify(next))
      clearPending()
      linked = next
      if (!same(local, latest)) edited()
      return 'synced'
    }
  }

  let queued: Promise<void> | undefined
  const check = () => {
    clearTimeout(timer)
    timer = undefined
    if (queued) return queued
    const request = Promise.resolve().then(() => lock(async () => {
      queued = undefined
      const outcome = await step()
      if (outcome) onStatus?.(outcome)
    })).catch(() => {
      if (queued === request) queued = undefined
      onStatus?.('error')
      // A rejected read must never become an empty account. Focus, reconnect
      // and the periodic refresh retry with the locally persisted edits.
      console.warn('FTube could not sync settings with FKN')
    })
    queued = request
    return request
  }
  const edited = () => {
    if (applying) return
    persistPending()
    clearTimeout(timer)
    timer = setTimeout(() => void check(), 500)
  }
  const flush = () => {
    if (!timer) return
    clearTimeout(timer)
    timer = undefined
    return check()
  }
  const accountChanged = (switched: boolean) => {
    if (switched) {
      generation++
      detach()
    }
    void check()
  }

  return { check, edited, flush, accountChanged }
}
