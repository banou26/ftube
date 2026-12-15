import type { FknLib } from './groups/sync-live'
import type { preferences } from './preferences'

import { FKN_BOUND_MS, within, type GroupSyncOutcome } from './groups/sync'
import { playerProfileDraft } from './player/control-profiles'

type Preferences = ReturnType<typeof preferences>
type SettingsFile = { file: string, values: Preferences }
type Link = SettingsFile & { device: Preferences }
type Cloud = Pick<FknLib['fs'], 'availability' | 'encryption' | 'readFileSealed' | 'isNotFound' | 'isConflict'> & {
  promises: { writeFile: (path: string, text: string, options: { ifUpdatedAt: string | null }) => Promise<void> }
}

/** Private, end-to-end encrypted file in this app's FKN storage. */
export const SETTINGS_PATH = 'settings/v1/settings.json'
const LINK = 'yt-client:settings-sync'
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
export const createSettingsSync = ({ fs, storage, read, apply, lock, onStatus }: {
  fs: Cloud
  onStatus?: (outcome: GroupSyncOutcome) => void
  storage: Storage
  read: () => Preferences
  apply: (values: Preferences) => void
  lock: (work: () => Promise<void>) => Promise<void>
}) => {
  const snapshot = (): Preferences => JSON.parse(JSON.stringify(read()))
  let before = snapshot()
  let linked: Link | undefined
  const saved = storage.getItem(LINK)
  if (saved) {
    const device: unknown = JSON.parse(saved).device
    if (!valid(device)) throw new Error('Invalid FTube device preferences')
    linked = { ...parse(saved), device }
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
    if (!linked) return
    restore(linked.device)
    linked = undefined
    storage.removeItem(LINK)
  }

  const step = async (): Promise<GroupSyncOutcome | undefined> => {
    const started = generation
    const current = () => started === generation
    const available = await within(FKN_BOUND_MS, fs.availability)
    if (!current()) return
    if (available === 'unknown') return 'unknown'
    if (available === 'disconnected') {
      detach()
      before = snapshot()
      return 'signed-out'
    }
    const { unlocked } = await within(FKN_BOUND_MS, fs.encryption)
    if (!current()) return
    if (!unlocked) return 'locked'

    for (let attempt = 0; attempt < 3; attempt++) {
      const data = await within(FKN_BOUND_MS, () => fs.readFileSealed(SETTINGS_PATH)).catch((error: unknown) => {
        if (fs.isNotFound(error)) return null
        throw error
      })
      if (!current()) return
      const remote = data && parse(new TextDecoder().decode(data.data))
      if (linked && linked.file !== remote?.file) detach()

      const local = snapshot()
      const device = linked?.device ?? local
      const file = remote?.file ?? crypto.randomUUID()
      const values = remote ? mergePreferences(remote.values, linked?.values ?? before, local) : local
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
      const next = { file, device, values }
      if (!same(next, linked)) storage.setItem(LINK, JSON.stringify(next))
      linked = next
      restore(mergePreferences(values, local, latest))
      if (!same(local, latest)) edited()
      return 'synced'
    }
  }

  let queued: Promise<void> | undefined
  const check = () => {
    clearTimeout(timer)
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
    clearTimeout(timer)
    timer = setTimeout(() => void check(), 500)
  }
  const accountChanged = (switched: boolean) => {
    if (switched) {
      generation++
      detach()
    }
    void check()
  }

  return { check, edited, accountChanged }
}
