import type { FknLib } from './groups/sync-live'
import type { InboxFilterPreferences, InboxType } from './notifications/filters'

import { E2E_RETIRED_FORMAT_MESSAGE, E2E_STALE_EPOCH_MESSAGE } from '@fkn/lib/messages'

import { FKN_BOUND_MS, within, type GroupSyncOutcome } from './groups/sync'
import { INBOX_TYPES } from './notifications/filters'
import { playerProfileDraft } from './player/control-profiles'
import { defaultPreferences, type preferences } from './preferences'
import { MAX_BACKGROUND_IMAGE_BYTES } from './theme/background'

type Preferences = ReturnType<typeof preferences>
type SettingsFile = { file: string, values: Preferences }
type Link = SettingsFile & { device: Preferences }
type CloudWrite = {
  (path: string, data: string | Uint8Array, options: { ifUpdatedAt: string | null }): Promise<unknown>
  (path: string, data: string | Uint8Array): Promise<unknown>
}
type Cloud = Pick<FknLib['fs'], 'availability' | 'encryption' | 'readFileSealed' | 'isNotFound' | 'isConflict'> & {
  promises: {
    readFile?: (path: string) => Promise<Uint8Array | string>
    writeFile: CloudWrite
    unlink?: (path: string) => Promise<unknown>
  }
}

export type BackgroundImageSyncStore = {
  read: (id: string) => Promise<{ bytes: Uint8Array, name: string, mimeType: string } | undefined>
  save: (id: string, bytes: Uint8Array, name: string) => Promise<boolean>
  remove?: (id: string) => Promise<void>
  protect?: (id: string | undefined) => void
}

/** Private, end-to-end encrypted file in this app's FKN storage. */
export const SETTINGS_PATH = 'settings/v1/settings.json'
/** Encrypted directory holding uploaded custom background images referenced by `pageBackground.imageId`. */
export const BACKGROUND_DIR = 'settings/v1/backgrounds'
/** Longer bound for encrypted custom background image transfers (up to 20 MiB). */
export const FKN_IMAGE_BOUND_MS = 60_000
const LINK = 'yt-client:settings-sync'
const PENDING = 'yt-client:settings-sync-base'
const BACKGROUND_ID_RE = /^[A-Za-z0-9_-]{1,128}$/
const INBOX_HASH_RE = /^[0-9a-f]{64}$/
const DISMISSED_LIMIT = 500
const INBOX_TYPE_ORDER: readonly InboxType[] = INBOX_TYPES.map(entry => entry.type)
const GONE_FOR_GOOD = [E2E_STALE_EPOCH_MESSAGE, E2E_RETIRED_FORMAT_MESSAGE].map(message => message.split(': ')[0]!)

const goneForGood = (error: unknown) =>
  error instanceof Error && GONE_FOR_GOOD.some(code => error.message.startsWith(code))

/** Builds a validated cloud storage path for a custom background image ID. */
export const backgroundImagePath = (id: string): string => {
  if (!BACKGROUND_ID_RE.test(id)) throw new Error('Invalid background image ID')
  return `${BACKGROUND_DIR}/${id}`
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

const valid = (value: unknown): value is Preferences => record(value)
  && record(value.settings) && record(value.feed) && record(value.chat) && record(value.party)
  && Array.isArray(value.icons) && record(value.search) && record(value.downloads)
  && (value.dismissed === undefined || (record(value.dismissed)
    && Array.isArray(value.dismissed.videos) && Array.isArray(value.dismissed.channels)))
  && (value.inboxFilters === undefined || record(value.inboxFilters))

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

// Older builds (0.0.86) strip pageBackground.imageId/imageName while leaving kind: 'image'.
const preserveStrippedBackgroundImage = (remoteValues: Preferences, localValues: Preferences): Preferences => {
  const remoteBg = remoteValues.settings.pageBackground
  const localBg = localValues.settings.pageBackground
  if (remoteBg.kind === 'image' && !remoteBg.imageId && localBg.imageId) {
    return {
      ...remoteValues,
      settings: {
        ...remoteValues.settings,
        pageBackground: {
          ...remoteBg,
          imageId: localBg.imageId,
          ...(localBg.imageName ? { imageName: localBg.imageName } : {}),
        },
      },
    }
  }
  return remoteValues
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

const asStringList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.length > 0) : []

const mergeStringSet = (remote: unknown, base: unknown, current: unknown, limit?: number): string[] => {
  const remoteList = asStringList(remote)
  const baseList = asStringList(base)
  const currentList = asStringList(current)
  if (same(baseList, currentList)) return limit ? remoteList.slice(-limit) : remoteList
  const baseSet = new Set(baseList)
  const currentSet = new Set(currentList)
  const removed = new Set(baseList.filter(item => !currentSet.has(item)))
  const added = currentList.filter(item => !baseSet.has(item))
  const seen = new Set<string>()
  const merged: string[] = []
  for (const item of [...remoteList.filter(entry => !removed.has(entry)), ...added]) {
    if (seen.has(item)) continue
    seen.add(item)
    merged.push(item)
  }
  return limit ? merged.slice(-limit) : merged
}

const asInboxMap = (value: unknown): Record<string, Record<string, InboxType[]>> => {
  if (!record(value)) return {}
  const out: Record<string, Record<string, InboxType[]>> = {}
  for (const [hash, channels] of Object.entries(value)) {
    if (!INBOX_HASH_RE.test(hash) || !record(channels)) continue
    const clean: Record<string, InboxType[]> = {}
    for (const [channelId, rawTypes] of Object.entries(channels)) {
      if (!channelId || !Array.isArray(rawTypes)) continue
      const present = new Set(rawTypes)
      const types = INBOX_TYPE_ORDER.filter(type => present.has(type))
      if (types.length > 0) clean[channelId] = types
    }
    if (Object.keys(clean).length > 0) out[hash] = clean
  }
  return out
}

const mergeInboxFilters = (remote: unknown, base: unknown, current: unknown): InboxFilterPreferences => {
  const rMap = asInboxMap(remote)
  const bMap = asInboxMap(base)
  const cMap = asInboxMap(current)
  const next: InboxFilterPreferences = {}
  for (const hash of new Set([...Object.keys(rMap), ...Object.keys(bMap), ...Object.keys(cMap)])) {
    const rCh = rMap[hash] ?? {}
    const bCh = bMap[hash] ?? {}
    const cCh = cMap[hash] ?? {}
    if (same(bCh, cCh)) {
      if (Object.keys(rCh).length > 0) next[hash] = rCh
      continue
    }
    const mergedChannels: Record<string, InboxType[]> = {}
    for (const channelId of new Set([...Object.keys(rCh), ...Object.keys(bCh), ...Object.keys(cCh)])) {
      const rTypes = rCh[channelId] ?? []
      const bTypes = bCh[channelId] ?? []
      const cTypes = cCh[channelId] ?? []
      if (same(bTypes, cTypes)) {
        if (rTypes.length > 0) mergedChannels[channelId] = rTypes
        continue
      }
      const present = new Set(mergeStringSet(rTypes, bTypes, cTypes))
      const types = INBOX_TYPE_ORDER.filter(type => present.has(type))
      if (types.length > 0) mergedChannels[channelId] = types
    }
    if (Object.keys(mergedChannels).length > 0) next[hash] = mergedChannels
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
  values.dismissed = {
    videos: mergeStringSet(remote.dismissed?.videos, base.dismissed?.videos, current.dismissed?.videos, DISMISSED_LIMIT),
    channels: mergeStringSet(remote.dismissed?.channels, base.dismissed?.channels, current.dismissed?.channels, DISMISSED_LIMIT),
  }
  values.inboxFilters = mergeInboxFilters(remote.inboxFilters, base.inboxFilters, current.inboxFilters)
  if (same(base.settings, current.settings) || same(base.settings, remote.settings)) return values
  const profiles = base.settings.playerProfiles
  if (same(profiles, current.settings.playerProfiles) && same(profiles, remote.settings.playerProfiles)) return values
  const merged = merge(byProfile(remote.settings), byProfile(base.settings), byProfile(current.settings)) as ReturnType<typeof byProfile>
  const items = Object.values(merged.items)
  const active = items.find(item => item.id === merged.activeId) ?? items[0]!
  const draft = playerProfileDraft({ ...active.snapshot, playerProfiles: { activeId: active.id, items } })
  return { ...values, settings: { ...values.settings, ...draft } }
}

const toBytes = (raw: Uint8Array | string): Uint8Array =>
  typeof raw === 'string' ? new TextEncoder().encode(raw) : new Uint8Array(raw)

const withImageMeta = (values: Preferences, imageId: string | undefined, imageName: string | undefined): Preferences => {
  const pageBackground = { ...values.settings.pageBackground }
  if (imageId) {
    pageBackground.imageId = imageId
    if (imageName) pageBackground.imageName = imageName
    else delete pageBackground.imageName
  } else {
    delete pageBackground.imageId
    delete pageBackground.imageName
  }
  return { ...values, settings: { ...values.settings, pageBackground } }
}

/**
 * Reconcile FTube preferences with encrypted FKN storage. A random file ID separates
 * accounts without retaining account details. The device copy comes back on sign-out.
 */
export const createSettingsSync = ({ fs, storage, read, apply, lock, onStatus, initial, defaults, backgroundImages }: {
  fs: Cloud
  onStatus?: (outcome: GroupSyncOutcome) => void
  storage: Storage
  read: () => Preferences
  apply: (values: Preferences) => void
  lock: (work: () => Promise<void>) => Promise<void>
  initial?: Preferences
  defaults?: Preferences
  backgroundImages?: BackgroundImageSyncStore
}) => {
  const snapshot = (values: Preferences = read()): Preferences => JSON.parse(JSON.stringify(values))
  const schema = snapshot(defaults ?? defaultPreferences())

  const readLinkSafe = (): Link | undefined => {
    try {
      const saved = storage.getItem(LINK)
      if (!saved) return undefined
      const device: unknown = JSON.parse(saved).device
      if (!valid(device)) return undefined
      return { ...parse(saved), device }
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

  let linked = readLinkSafe()
  backgroundImages?.protect?.(linked?.device.settings.pageBackground.imageId)
  let before = (!linked && readPending()) || snapshot(initial)
  const uploadedImages = new Set<string>()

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
    if (!linked) {
      backgroundImages?.protect?.(undefined)
      return
    }
    const accountImageId = linked.values.settings.pageBackground.imageId
    const deviceImageId = linked.device.settings.pageBackground.imageId
    restore(linked.device)
    backgroundImages?.protect?.(undefined)
    if (accountImageId && accountImageId !== deviceImageId) {
      void backgroundImages?.remove?.(accountImageId).catch(() => {})
    }
    linked = undefined
    uploadedImages.clear()
    storage.removeItem(LINK)
    clearPending()
  }

  const step = async (): Promise<GroupSyncOutcome | undefined> => {
    const started = generation
    const current = () => started === generation
    const available = await within(FKN_BOUND_MS, fs.availability)
    if (!current()) return
    linked = readLinkSafe()
    backgroundImages?.protect?.(linked?.device.settings.pageBackground.imageId)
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
      let gone = false
      const data = await within(FKN_BOUND_MS, () => fs.readFileSealed(SETTINGS_PATH)).catch((error: unknown) => {
        if (fs.isNotFound(error)) return null
        if (goneForGood(error)) {
          gone = true
          return null
        }
        throw error
      })
      if (!current()) return
      if (gone) {
        const still = await within(FKN_BOUND_MS, fs.encryption)
        if (!current()) return
        if (!still.unlocked) return 'locked'
      }
      const remote = data && parse(new TextDecoder().decode(data.data))
      linked = readLinkSafe()
      if (linked && !gone && linked.file !== remote?.file) detach()

      const local = snapshot()
      const device = linked?.device ?? local
      backgroundImages?.protect?.(device.settings.pageBackground.imageId)
      const file = gone ? crypto.randomUUID() : (remote?.file ?? crypto.randomUUID())
      const compatibleRemote = remote
        ? preserveStrippedBackgroundImage(preserveMissingRequired(remote.values, local, schema) as Preferences, local)
        : undefined
      const values = compatibleRemote ? mergePreferences(compatibleRemote, linked?.values ?? before, local) : local

      const remoteImageId = remote?.values.settings.pageBackground.imageId
      const remoteImageName = remote?.values.settings.pageBackground.imageName
      const targetImageId = values.settings.pageBackground.imageId
      let cloudValues = values
      let imageUploadFailed = false

      if (backgroundImages && targetImageId && (gone || targetImageId !== remoteImageId)) {
        let bgPath: string | undefined
        try {
          bgPath = backgroundImagePath(targetImageId)
        } catch {
          cloudValues = withImageMeta(values, undefined, undefined)
        }
        if (bgPath) {
          const localImg = await backgroundImages.read(targetImageId)
          if (!current()) return
          if (localImg && localImg.bytes.byteLength > 0 && localImg.bytes.byteLength <= MAX_BACKGROUND_IMAGE_BYTES) {
            const uploadKey = `${file}:${targetImageId}`
            if (!uploadedImages.has(uploadKey)) {
              try {
                await within(FKN_IMAGE_BOUND_MS, () => fs.promises.writeFile(bgPath, localImg.bytes))
                if (!current()) return
                uploadedImages.add(uploadKey)
              } catch {
                if (!current()) return
                imageUploadFailed = true
                console.warn('FTube could not upload background image to FKN')
                cloudValues = withImageMeta(values, remoteImageId, remoteImageName)
              }
            }
          } else {
            cloudValues = withImageMeta(values, undefined, undefined)
          }
        }
      }

      if (gone || !same(cloudValues, remote?.values)) {
        // The stamp comes from the same sealed read. A competing write makes us
        // reread and merge again, including edits made while the write waited.
        if (!gone && data && !data.updatedAt) throw new Error('Missing FKN file version')
        try {
          const payload = JSON.stringify({ file, values: cloudValues })
          await within(FKN_BOUND_MS, () => gone
            ? fs.promises.writeFile(SETTINGS_PATH, payload)
            : fs.promises.writeFile(SETTINGS_PATH, payload, { ifUpdatedAt: data?.updatedAt ?? null }))
        } catch (error) {
          if (!current()) return
          if (!gone && fs.isConflict(error) && attempt < 2) continue
          throw error
        }
      }
      if (!current()) return

      const committedImageId = cloudValues.settings.pageBackground.imageId
      if (!gone && remoteImageId && remoteImageId !== committedImageId && fs.promises.unlink) {
        uploadedImages.delete(`${file}:${remoteImageId}`)
        try {
          const oldPath = backgroundImagePath(remoteImageId)
          void within(FKN_BOUND_MS, () => fs.promises.unlink!(oldPath)).catch(() => {})
        } catch {
          // Ignore invalid legacy image IDs during cleanup.
        }
      }

      const latest = snapshot()
      const mergedFinal = mergePreferences(values, local, latest)
      const finalImageId = mergedFinal.settings.pageBackground.imageId
      if (backgroundImages && finalImageId && fs.promises.readFile) {
        const cached = await backgroundImages.read(finalImageId)
        if (!current()) return
        if (!cached) {
          try {
            const bgPath = backgroundImagePath(finalImageId)
            const rawBytes = await within(FKN_IMAGE_BOUND_MS, () => fs.promises.readFile!(bgPath))
            if (!current()) return
            const bytes = toBytes(rawBytes)
            await backgroundImages.save(finalImageId, bytes, mergedFinal.settings.pageBackground.imageName ?? 'Background image')
          } catch (error) {
            if (!current()) return
            if (!fs.isNotFound(error)) console.warn('FTube could not download background image from FKN')
          }
        }
      }

      restore(mergedFinal)
      const baseValues = keepKnownKeys(cloudValues, before, local) as Preferences
      const next = { file, device, values: baseValues }
      if (!same(next, linked)) storage.setItem(LINK, JSON.stringify(next))
      clearPending()
      linked = next
      if (!same(local, latest)) edited()
      return imageUploadFailed ? 'error' : 'synced'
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
