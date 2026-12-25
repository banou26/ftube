import type { FknLib } from './groups/sync-live'
import type { InboxFilterPreferences, InboxType } from './notifications/filters'

import { E2E_RETIRED_FORMAT_MESSAGE, E2E_STALE_EPOCH_MESSAGE } from '@fkn/lib/messages'

import { coerceOverScreenSettings } from './components/over-screen-messages'
import { homeEdit } from './feeds/home-tags'
import { readFeedViewSettings } from './feeds/settings'
import { FKN_BOUND_MS, within, type SyncOutcome } from './account/sync'
import { merge, mergeList, record, same } from './merge'
import { INBOX_TYPES } from './notifications/filters'
import { coercePartyChatSettings } from './party/over-screen'
import { playerProfileDraft } from './player/control-profiles'
import { defaultPreferences, type preferences } from './preferences'
import { readSettings } from './settings'
import { MAX_BACKGROUND_IMAGE_BYTES } from './theme/background'

type Preferences = ReturnType<typeof preferences>
type SettingsFile = { file: string, values: Preferences }
/**
 * What this device had before it was linked, beside the account's values as last synced. `id` tells one link from the
 * next, and `account` is FKN's ID for the account, absent when it was not known.
 */
type Link = SettingsFile & { device: Preferences, id?: string, account?: string }
/** What edits made without a link are measured from, and the account they were made under, once it is known. */
type Base = Preferences & { account?: string }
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
// how long FKN takes to tell one tab of a sign-in that another tab already knows of
const TOLD_LATE_MS = 1_000
// how long the tab that made a change has to sync it, before the others look whether it did
const FOLLOW_MS = 5_000
export const SETTINGS_LINK = 'yt-client:settings-sync'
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

/** Whether a settings link of an account is stored in this browser. */
export const hasSettingsLink = (storage: Storage) => {
  try {
    return storage.getItem(SETTINGS_LINK) !== null
  } catch {
    return false
  }
}

/** The same link, also when a tab running an older build saved it again without its `id`. */
const sameLink = (a: Link | undefined, b: Link | undefined) =>
  Boolean(a && b && a.file === b.file && (!a.id || !b.id || a.id === b.id))

/** The values as this build reads them: what only a newer build can read then never looks like an edit made here. */
const asRead = <T extends Preferences>(values: T): T => JSON.parse(JSON.stringify({
  ...values,
  settings: { ...readSettings(values.settings), extensionSeen: undefined },
  feed: readFeedViewSettings(values.feed),
  chat: coerceOverScreenSettings(values.chat),
  party: coercePartyChatSettings(values.party),
}))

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

const CHOICE_MARKS = [
  ['theme', 'themeChosen'], ['captionsEnabled', 'captionsChosen'], ['appIcon', 'appIconChosen'],
] as const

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

/** What is blocked, followed and filtered by are lists of separate choices: one made here joins those of other devices. */
const mergeFeed = (values: Preferences['feed'], remote: Preferences['feed'], base: Preferences['feed'], current: Preferences['feed']) => {
  const there = readFeedViewSettings(remote)
  const next = { ...values }
  for (const key of ['blockedKeywords', 'blockedChannels', 'activeCustomFilterIds'] as const) {
    if (!same(base[key], current[key])) next[key] = mergeList(there[key], base[key], current[key], entry => entry.toLowerCase())
  }
  if (!same(base.customFilters, current.customFilters)) {
    next.customFilters = mergeList(there.customFilters, base.customFilters, current.customFilters, filter => filter.id)
  }
  if (!same(base.home, current.home)) next.home = { ...next.home, ...homeEdit(there.home, base.home, current.home) }
  return next
}

const mergePreferences = (remote: Preferences, base: Preferences, current: Preferences): Preferences => {
  const values = merge(remote, base, current) as Preferences
  if (!same(base.feed, current.feed)) values.feed = mergeFeed(values.feed, remote.feed, base.feed, current.feed)
  values.dismissed = {
    videos: mergeStringSet(remote.dismissed?.videos, base.dismissed?.videos, current.dismissed?.videos, DISMISSED_LIMIT),
    channels: mergeStringSet(remote.dismissed?.channels, base.dismissed?.channels, current.dismissed?.channels, DISMISSED_LIMIT),
  }
  values.inboxFilters = mergeInboxFilters(remote.inboxFilters, base.inboxFilters, current.inboxFilters)
  // A choice goes with the mark that it was made, which may be older than the base and then looks unchanged.
  for (const [choice, mark] of CHOICE_MARKS) {
    if (same(base.settings[choice], current.settings[choice])) continue
    values.settings = { ...values.settings, [mark]: current.settings[mark] }
  }
  if (same(base.settings, current.settings) || same(base.settings, remote.settings)) return values
  const profiles = base.settings.playerProfiles
  if (same(profiles, current.settings.playerProfiles) && same(profiles, remote.settings.playerProfiles)) return values
  const merged = merge(byProfile(remote.settings), byProfile(base.settings), byProfile(current.settings)) as ReturnType<typeof byProfile>
  const items = Object.values(merged.items)
  const active = items.find(item => item.id === merged.activeId) ?? items[0]!
  const draft = playerProfileDraft({ ...active.snapshot, playerProfiles: { activeId: active.id, items } })
  return { ...values, settings: { ...values.settings, ...draft } }
}

/** The settings of two devices without an account as one: `theirs`, with what was changed on this one. */
export const joinPreferences = (theirs: Preferences, ours: Preferences): Preferences =>
  mergePreferences(asRead(theirs), asRead(defaultPreferences()), asRead(ours))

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

/** A link from before 2026-12-21 lacks some of this device's own choices, which nothing of the account has replaced so far. */
const deviceOf = ({ values, device }: Link, local: Preferences): Preferences => {
  if (values.dismissed) return device
  const { imageId, imageName } = local.settings.pageBackground
  return withImageMeta({ ...local, ...device }, imageId, imageName)
}

/**
 * Reconcile FTube preferences with encrypted FKN storage. A random file ID and FKN's ID for the account keep the settings
 * of two accounts apart. The device copy comes back on sign-out.
 */
export const createSettingsSync = ({ fs, accountId, storage, read, apply, forget, lock, onStatus, initial, defaults, backgroundImages }: {
  fs: Cloud
  /** FKN's ID for the account signed in, locked or not. Undefined says that it is not known now, never that it is another. */
  accountId: () => Promise<string | undefined>
  onStatus?: (outcome: SyncOutcome) => void
  storage: Storage
  read: () => Preferences
  apply: (values: Preferences) => void
  /** Drops what this tab holds of an account beside the storage, once another tab took that account apart. */
  forget?: () => void
  lock: (work: () => Promise<void>) => Promise<void>
  initial?: Preferences
  defaults?: Preferences
  backgroundImages?: BackgroundImageSyncStore
}) => {
  const snapshot = (values: Preferences = read()) => asRead(values)
  const schema = snapshot(defaults ?? defaultPreferences())

  const readLinkSafe = (): Link | undefined => {
    try {
      const saved = storage.getItem(SETTINGS_LINK)
      if (!saved) return undefined
      const { device, id, account }: { device: unknown, id: unknown, account: unknown } = JSON.parse(saved)
      if (!valid(device)) return undefined
      return {
        ...parse(saved), device,
        ...(typeof id === 'string' ? { id } : {}),
        ...(typeof account === 'string' ? { account } : {}),
      }
    } catch {
      return undefined
    }
  }

  const readPending = (): Base | undefined => {
    try {
      const saved = storage.getItem(PENDING)
      if (!saved) return undefined
      const parsed: unknown = JSON.parse(saved)
      return valid(parsed) ? asRead(parsed) : undefined
    } catch {
      return undefined
    }
  }

  let linked = readLinkSafe()
  backgroundImages?.protect?.(linked?.device.settings.pageBackground.imageId)
  let before: Base = (!linked && readPending()) || snapshot(initial)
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

  const linkIsGone = () => {
    try {
      return storage.getItem(SETTINGS_LINK) === null
    } catch {
      return false
    }
  }
  // what edits made without a link are measured from: the device as it was before the first of them
  const unlinkedBase = () => readPending() ?? snapshot()
  /** Take the link as another tab may have left it. Once that tab removed it, edits start from the device as it is now. */
  const reread = () => {
    const had = linked
    linked = readLinkSafe() ?? (linkIsGone() ? undefined : linked)
    if (had && !sameLink(had, linked)) forget?.()
    if (had && !linked) before = unlinkedBase()
    backgroundImages?.protect?.(linked?.device.settings.pageBackground.imageId)
  }

  // the link this tab started from, or finished its last step with
  let own = linked
  // told of another account: this tab's link then, to be taken apart inside the lock, or this device as it was without one
  let leaving: { own?: Link, device?: Preferences } | undefined
  // a change told before FKN's first answer is that answer: FKN reports its own sign-in at the start of a page as a switch
  let answered = false
  let abandon = () => {}
  let abandoned = new Promise<void>(resolve => { abandon = resolve })
  let generation = 0
  let applying = false
  let signedOut = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let late: ReturnType<typeof setTimeout> | undefined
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

  /** Removes the pictures of an account from this browser, but not one that `kept` still shows. */
  const removePictures = (ids: readonly (string | undefined)[], kept: readonly Preferences[]) => {
    for (const id of new Set(ids)) {
      if (id && !kept.some(({ settings }) => settings.pageBackground.imageId === id)) void backgroundImages?.remove?.(id).catch(() => {})
    }
  }

  const detach = () => {
    if (!linked) return
    const { file, values, device } = linked
    // a picture chosen here may not have reached the account yet
    const pictures = [values, snapshot()].map(({ settings }) => settings.pageBackground.imageId)
    try {
      // a full storage may only have room for the device's own settings once the account's copy is gone
      storage.setItem(SETTINGS_LINK, JSON.stringify({ file, device }))
    } catch {
      // the whole link goes below
    }
    restore(device)
    backgroundImages?.protect?.(undefined)
    removePictures(pictures, [device])
    linked = undefined
    uploadedImages.clear()
    storage.removeItem(SETTINGS_LINK)
    clearPending()
  }

  /** What was changed without a link under another account is this device's own, and not for this account. */
  const measureFor = (account: string | undefined) => {
    const kept = readPending()
    before = kept ?? before
    // it is known whose the changes are, and not who is signed in now
    if (before.account && !account) return
    // without the ID they were made under, only being told of the change says that it is another
    const other = before.account ? account !== before.account : leaving?.device !== undefined
    if (!other && account === before.account) return
    before = { ...(other ? leaving?.device ?? snapshot() : before), account }
    if (!kept) return
    try {
      storage.setItem(PENDING, JSON.stringify(before))
    } catch {
      // a full storage keeps the one it has
    }
  }

  const step = async (): Promise<SyncOutcome | undefined> => {
    const started = generation
    const current = () => started === generation
    reread()
    // The account's settings leave the device at once, whatever FKN answers. A link that another tab made since is not touched.
    if (leaving && sameLink(linked, leaving.own)) detach()
    if (leaving) leaving.own = undefined
    let available = await within(FKN_BOUND_MS, fs.availability)
    if (!current()) return
    reread()
    if (available === 'disconnected' && linked && !sameLink(linked, own)) {
      // Another tab signed in, and FKN may only be about to tell this one.
      await new Promise(resolve => setTimeout(resolve, TOLD_LATE_MS))
      if (!current()) return
      available = await within(FKN_BOUND_MS, fs.availability)
      if (!current()) return
      reread()
    }
    if (available === 'unknown') {
      if (!linked && !signedOut) persistPending()
      return 'unknown'
    }
    answered = true
    if (available === 'disconnected') {
      detach()
      before = snapshot()
      clearPending()
      return 'signed-out'
    }
    const [{ unlocked }, account] = await Promise.all([
      within(FKN_BOUND_MS, fs.encryption),
      within(FKN_BOUND_MS, accountId, () => undefined),
    ])
    if (!current()) return
    if (linked?.account && account && linked.account !== account) detach()
    if (!linked) measureFor(account)
    if (!unlocked) {
      if (!linked) persistPending()
      return 'locked'
    }
    // nothing but the ID tells whose the changes are that waited for an account to open
    if (!linked && before.account && !account) return 'unknown'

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
        // the account's pictures went with the key too
        uploadedImages.clear()
      }
      const remote = data && parse(new TextDecoder().decode(data.data))
      reread()
      // a file that cannot be opened does not say whose it is, and then only the ID does
      if (linked && gone && !account) return 'unknown'
      if (linked && !gone && linked.file !== remote?.file) detach()

      const local = snapshot()
      const device = linked ? deviceOf(linked, local) : local
      backgroundImages?.protect?.(device.settings.pageBackground.imageId)
      // written again after a key reset, the file keeps its name: another device still has it under its own link
      const file = remote?.file ?? (gone && linked ? linked.file : undefined) ?? crypto.randomUUID()
      const compatibleRemote = remote
        ? preserveStrippedBackgroundImage(preserveMissingRequired(remote.values, local, schema) as Preferences, local)
        : undefined
      const values = compatibleRemote ? mergePreferences(compatibleRemote, linked ? asRead(linked.values) : before, local) : local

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

      const { imageId: finalImageId, imageName } = mergePreferences(values, local, snapshot()).settings.pageBackground
      if (backgroundImages && finalImageId && fs.promises.readFile) {
        const cached = await backgroundImages.read(finalImageId)
        if (!current()) return
        if (!cached) {
          try {
            const bgPath = backgroundImagePath(finalImageId)
            const rawBytes = await within(FKN_IMAGE_BOUND_MS, () => fs.promises.readFile!(bgPath))
            if (!current()) return
            await backgroundImages.save(finalImageId, toBytes(rawBytes), imageName ?? 'Background image')
            // a sign-out meanwhile did not know of this picture yet
            if (!current()) removePictures([finalImageId], [device])
          } catch (error) {
            if (current() && !fs.isNotFound(error)) console.warn('FTube could not download background image from FKN')
          }
          if (!current()) return
        }
      }

      // Read after the last wait. The image can take a minute, and what is changed meanwhile must not be put back.
      const latest = snapshot()
      restore(mergePreferences(values, local, latest))
      const baseValues = keepKnownKeys(asRead(cloudValues), before, local) as Preferences
      const whose = account ?? linked?.account
      const next: Link = { file, values: baseValues, device, id: linked?.id ?? crypto.randomUUID(), ...(whose ? { account: whose } : {}) }
      try {
        if (!same(next, linked)) storage.setItem(SETTINGS_LINK, JSON.stringify(next))
      } catch (error) {
        // Without a link the account's settings would pass for the device's own from now on.
        if (!linked) {
          restore(latest)
          removePictures([finalImageId], [latest])
        }
        throw error
      }
      removePictures([linked?.values.settings.pageBackground.imageId], [baseValues, device])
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
      // a change of account frees the lock at once, whatever this step still waits for
      const outcome = await Promise.race([step(), abandoned])
      if (!outcome) return
      if (outcome !== 'unknown') {
        own = linked
        leaving = undefined
        signedOut = outcome === 'signed-out'
      }
      onStatus?.(outcome)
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
    // what changes while signed out is this device's own, and never goes to the next account
    if (!signedOut) persistPending()
    clearTimeout(timer)
    timer = setTimeout(() => void check(), 500)
  }
  const flush = () => {
    if (!timer) return
    clearTimeout(timer)
    timer = undefined
    return check()
  }
  /** A change that another tab made, which syncs it unless it was closed too soon. */
  const followed = () => {
    clearTimeout(late)
    late = setTimeout(() => {
      reread()
      const synced = linked && asRead(linked.values)
      if (synced && !same(merge(synced, synced, snapshot()), synced)) void check()
    }, FOLLOW_MS)
  }
  const accountChanged = (switched: boolean) => {
    // Signing out in FTube itself is no switch for FKN, and must not wait for a step under way either.
    if (!switched) {
      void within(FKN_BOUND_MS, fs.availability).then((available) => { if (available === 'disconnected') accountChanged(true) }, () => {})
    }
    if (switched) {
      generation++
      if (answered) leaving = { own, device: readLinkSafe() ? undefined : snapshot() }
      abandon()
      abandoned = new Promise(resolve => { abandon = resolve })
    }
    // Another tab may have changed this device since, which this tab was not told as an edit of its own.
    if (signedOut && !linked) {
      before = unlinkedBase()
      signedOut = false
    }
    void check()
  }

  return { check, edited, followed, flush, accountChanged, linkChanged: reread }
}
