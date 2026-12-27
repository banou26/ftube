import { useEffect, useState } from 'preact/hooks'

import type { DownloadFormatOption, FrameApi, StartDownloadOptions, StartDownloadResult } from '../frame/protocol'
import type { AudioExport } from './audio-export'
import type { TrimRange } from './trim'

import { startEngine } from '../engine/client'
import { playbackRefusal } from '../frame/protocol'
import { showToast } from '../components/ui/toast'
import { MAX_DOWNLOAD_BYTES, MAX_DOWNLOAD_ERROR } from './bytes'
import { muxInWorker } from './mux-client'
import { formatClipFilenameSuffix, formatClipLabel, normalizeTrimRange } from './trim'

/** Target video metadata passed when opening the download picker or queuing a download. */
export type DownloadTarget = {
  videoId: string
  title: string
  thumbnail?: string | null
  channelName?: string | null
}

/** One active or completed download tracked by the client download manager. */
export type DownloadItem = {
  id: string
  videoId: string
  title: string
  channelName?: string
  thumbnail?: string
  mode: 'video' | 'audio'
  container: DownloadFormatOption['container'] | AudioExport
  qualityLabel: string
  clipLabel?: string
  filename: string
  status: 'starting' | 'downloading' | 'muxing' | 'converting' | 'completed' | 'failed' | 'cancelled'
  loadedBytes: number
  totalBytes?: number
  sizeBytes?: number
  error?: string
  createdAt: number
  completedAt?: number
  blobUrl?: string
  saveState?: 'ready' | 'saved'
  /** Kept in FTube to be watched there, or in FKN's storage, in place of a file. Once it is, src/offline has it and this list does not. */
  kept?: 'FTube' | 'FKN'
}

/** Arguments accepted by `startVideoDownload`. */
export type StartVideoDownloadInput = {
  target: DownloadTarget
  mode: 'video' | 'audio'
  videoKey?: string
  audioKey: string
  qualityLabel: string
  container: DownloadItem['container']
  estimatedBytes?: number
  durationMs?: number
  trim?: TrimRange
}

export const DOWNLOADS_STORAGE_KEY = 'yt-client:downloads'
export const DOWNLOAD_INTERRUPTED = 'Download interrupted. Try again.'

export const downloadError = (error: unknown): string => {
  const message = playbackRefusal(error)?.title ?? (error instanceof Error ? error.message : String(error))
  if (/^(yt-client:|youtube: unknown download session )/.test(message)) return DOWNLOAD_INTERRUPTED
  return message.replace(/^youtube:\s*/i, '')
}

const MAX_HISTORY = 100
const FINAL_STATUSES = new Set<DownloadItem['status']>(['completed', 'failed', 'cancelled'])

// Bounded so completed downloads do not hold gigabytes of Blob backing memory across a long session.
export const MAX_CACHED_BLOB_BYTES = 128 * 1024 * 1024
const EPHEMERAL_BLOB_REVOKE_MS = 15_000

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

const defaultStorage = (): StorageLike | undefined => {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : undefined
  } catch {
    return undefined
  }
}

/** Sanitizes a video title into a filesystem-safe download filename with extension `ext` and optional clip suffix. */
export const sanitizeFilename = (title: string, ext: string, trim?: TrimRange): string => {
  // Replace C0 control characters without splitting UTF-16 surrogate pairs.
  // oxlint-disable-next-line no-control-regex
  const withoutControls = title.replace(/[\u0000-\u001f]/g, ' ')
  const cleaned = withoutControls
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, '')
  const extension = ext.replace(/^\.+/, '').trim() || 'bin'
  const suffix = trim ? ` (${formatClipFilenameSuffix(trim)})` : ''
  const maxBaseLen = Math.max(16, 120 - suffix.length)
  const base = (cleaned || 'video').slice(0, maxBaseLen).trim()
  return `${base}${suffix}.${extension}`
}

/** Formats a byte count into a short human-readable string (`B`, `KB`, `MB`, `GB`). */
export const formatBytes = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return unit === 0 ? `${Math.round(value)} ${units[unit]}` : `${value.toFixed(1)} ${units[unit]}`
}

/** Reads persisted download history entries from browser storage, ignoring active or corrupt entries. */
export const readDownloadHistory = (storage?: StorageLike): DownloadItem[] => readHistory(storage) ?? []

/** The stored history, or undefined while it cannot be read, which is not an empty one. */
const readHistory = (storage: StorageLike | undefined = defaultStorage()): DownloadItem[] | undefined => {
  if (!storage) return []
  try {
    const raw = storage.getItem(DOWNLOADS_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((entry): entry is DownloadItem => {
        if (!entry || typeof entry !== 'object') return false
        const candidate = entry as Partial<DownloadItem>
        return typeof candidate.id === 'string'
          && typeof candidate.videoId === 'string'
          && typeof candidate.title === 'string'
          && (candidate.mode === 'video' || candidate.mode === 'audio')
          && (candidate.container === 'mp4' || candidate.container === 'm4a' || candidate.container === 'webm'
            || (candidate.mode === 'audio' && (candidate.container === 'mp3' || candidate.container === 'wav')))
          && typeof candidate.filename === 'string'
          && FINAL_STATUSES.has(candidate.status as DownloadItem['status'])
      })
      .slice(0, MAX_HISTORY)
      .map((entry) => ({
        ...entry, blobUrl: undefined, saveState: undefined,
        ...(entry.error && { error: downloadError(entry.error) }),
      }))
  } catch {
    return undefined
  }
}

/** Persists completed/failed/cancelled download metadata (excluding ephemeral Blob URLs), and tells whether it could. */
export const writeDownloadHistory = (
  items: readonly DownloadItem[],
  storage: StorageLike | undefined = defaultStorage(),
): boolean => {
  if (!storage) return false
  try {
    const serializable = items
      .filter(isPast)
      .slice(0, MAX_HISTORY)
      .map(({ blobUrl: _blobUrl, saveState: _saveState, ...rest }) => rest)
    storage.setItem(DOWNLOADS_STORAGE_KEY, JSON.stringify(serializable))
    return true
  } catch {
    return false
  }
}

/** Returns whether a download item is currently in flight. */
export const isDownloadActive = (item: Pick<DownloadItem, 'status'>): boolean =>
  item.status === 'starting' || item.status === 'downloading' || item.status === 'muxing' || item.status === 'converting'

/** Whether an item belongs in the history of downloads. */
export const isPast = (item: Pick<DownloadItem, 'status' | 'kept'>): boolean =>
  !isDownloadActive(item) && item.kept !== 'FKN' && !(item.kept && item.status === 'completed')

/** Returns a whole percentage (0 to 100) for a download item when `totalBytes` is known. */
export const downloadPercent = (item: Pick<DownloadItem, 'loadedBytes' | 'totalBytes'>): number | undefined =>
  item.totalBytes && item.totalBytes > 0
    ? Math.min(100, Math.round((item.loadedBytes / item.totalBytes) * 100))
    : undefined

/** Human-readable status label shared by the Downloads page and floating progress menu. */
export const downloadStatusLabel = (status: DownloadItem['status']): string => {
  if (status === 'starting') return 'Preparing…'
  if (status === 'downloading') return 'Downloading…'
  if (status === 'converting') return 'Converting…'
  if (status === 'muxing') return 'Muxing MP4…'
  if (status === 'cancelled') return 'Cancelled'
  if (status === 'failed') return 'Failed'
  return 'Completed'
}

/** Explicit status label for completed and in-flight downloads across the tray and Downloads page. */
export const downloadItemStatusLabel = (
  item: Pick<DownloadItem, 'status' | 'blobUrl' | 'saveState' | 'kept'>,
): string => {
  if (item.status === 'completed') {
    if (item.kept) return `Kept in ${item.kept}`
    if (item.blobUrl) return item.saveState === 'saved' ? 'Saved again' : 'Sent to browser downloads'
    return 'Saved earlier (re-download to save)'
  }
  if (item.kept === 'FKN' && item.status === 'downloading') return 'Uploading…'
  return downloadStatusLabel(item.status)
}

/** Floating header tray snapshot containing active downloads and current-session finished items not yet dismissed. */
export type DownloadTraySnapshot = {
  items: DownloadItem[]
  active: DownloadItem[]
  startedSeq: number
}

let items: DownloadItem[] = readDownloadHistory()
let dialogTarget: DownloadTarget | undefined
let nextSeq = 0
let startedSeq = 0

const itemListeners = new Set<(value: DownloadItem[]) => void>()
const trayListeners = new Set<(snapshot: DownloadTraySnapshot) => void>()
const dialogListeners = new Set<(target: DownloadTarget | undefined) => void>()
const trayIds = new Set<string>()
const remoteIds = new Map<string, string>()
const cancels = new Map<string, AbortController>()
const blobUrls = new Map<string, string>()
const blobSizes = new Map<string, number>()
const blobRevokeTimers = new Map<string, ReturnType<typeof setTimeout>>()

export const getDownloadTray = (): DownloadTraySnapshot => {
  const trayItems = items.filter((item) => isDownloadActive(item) || trayIds.has(item.id))
  return {
    items: trayItems,
    active: trayItems.filter(isDownloadActive),
    startedSeq,
  }
}

const publishTray = () => {
  const snapshot = getDownloadTray()
  for (const listener of trayListeners) listener(snapshot)
}

const revokeBlob = (id: string) => {
  const timer = blobRevokeTimers.get(id)
  if (timer) {
    clearTimeout(timer)
    blobRevokeTimers.delete(id)
  }
  blobSizes.delete(id)
  const url = blobUrls.get(id)
  if (!url) return
  blobUrls.delete(id)
  try {
    URL.revokeObjectURL(url)
  } catch {}
}

const evictOldBlobs = (keepId: string) => {
  let cachedBytes = 0
  for (const bytes of blobSizes.values()) cachedBytes += bytes
  if (cachedBytes <= MAX_CACHED_BLOB_BYTES) return
  const evicted: string[] = []
  for (const id of blobUrls.keys()) {
    if (cachedBytes <= MAX_CACHED_BLOB_BYTES) break
    if (id === keepId) continue
    cachedBytes -= blobSizes.get(id) ?? 0
    revokeBlob(id)
    evicted.push(id)
  }
  if (evicted.length > 0) {
    const evictedSet = new Set(evicted)
    items = items.map((entry) => (evictedSet.has(entry.id) ? { ...entry, blobUrl: undefined } : entry))
  }
}

const publishItems = (next: DownloadItem[]) => {
  const kept = next.slice(0, MAX_HISTORY)
  const ids = new Set(kept.map(({ id }) => id))
  for (const { id } of [...items, ...next]) {
    if (ids.has(id)) continue
    trayIds.delete(id)
    revokeBlob(id)
  }
  items = kept
  for (const listener of itemListeners) listener(items)
  publishTray()
}

// finished downloads that are or were in storage: one of these that is gone from it was removed in another tab
const storedIds = new Set(items.map(({ id }) => id))

// removed here while storage refused to be written, which still lists them
const refusedRemovals = new Set<string>()

/** The finished downloads of every tab, and those of this one that storage refused. */
const history = (): DownloadItem[] => {
  const finished = items.filter(item => !isDownloadActive(item))
  const stored = readHistory()
  if (!stored) return finished
  for (const { id } of stored) storedIds.add(id)
  return [...finished.filter(({ id }) => !storedIds.has(id)), ...stored.filter(({ id }) => !refusedRemovals.has(id))]
}

/** Shows `finished` beside this tab's running downloads. A file still in memory stays with its entry. */
const showHistory = (finished: readonly DownloadItem[]) => {
  const here = new Map(items.map(item => [item.id, item]))
  publishItems([
    ...items.filter(isDownloadActive),
    ...finished.map(entry => ({ ...entry, blobUrl: here.get(entry.id)?.blobUrl, saveState: here.get(entry.id)?.saveState })),
  ].sort((a, b) => b.createdAt - a.createdAt))
}

/** Makes one change to the history as stored now, never this tab's copy of it, which another tab may have changed since. */
const saveHistory = (change: (finished: DownloadItem[]) => DownloadItem[]) => {
  const before = history()
  const next = change(before).sort((a, b) => b.createdAt - a.createdAt)
  if (writeDownloadHistory(next)) {
    refusedRemovals.clear()
    for (const { id } of next.filter(isPast)) storedIds.add(id)
  } else {
    const kept = new Set(next.map(({ id }) => id))
    for (const { id } of before) if (!kept.has(id)) refusedRemovals.add(id)
  }
  showHistory(next)
}

if (typeof window !== 'undefined') window.addEventListener?.('storage', (event: StorageEvent) => {
  if (event.key !== DOWNLOADS_STORAGE_KEY && event.key !== null) return
  if (!event.storageArea || event.storageArea === defaultStorage()) showHistory(history())
})

const updateItem = (id: string, patch: Partial<DownloadItem>, persist = false) => {
  const next = items.map((item) => (item.id === id ? { ...item, ...patch } : item))
  const changed = next.find((item) => item.id === id)
  if (!persist || !changed) return publishItems(next)
  items = next
  saveHistory(finished => [changed, ...finished.filter((entry) => entry.id !== id)])
}

export const triggerBrowserSave = (blobUrl: string, filename: string) => {
  if (typeof document === 'undefined') return
  const link = document.createElement('a')
  link.href = blobUrl
  link.download = filename
  link.style.display = 'none'
  document.body.appendChild(link)
  link.click()
  link.remove()
}

export const openDownloadDialog = (target: DownloadTarget) => {
  dialogTarget = target
  for (const listener of dialogListeners) listener(dialogTarget)
}

export const closeDownloadDialog = () => {
  dialogTarget = undefined
  for (const listener of dialogListeners) listener(undefined)
}

export const useDownloadDialogTarget = (): DownloadTarget | undefined => {
  const [current, setCurrent] = useState(dialogTarget)
  useEffect(() => {
    dialogListeners.add(setCurrent)
    setCurrent(dialogTarget)
    return () => {
      dialogListeners.delete(setCurrent)
    }
  }, [])
  return current
}

export const getDownloads = (): readonly DownloadItem[] => items

export const useDownloads = (): readonly DownloadItem[] => {
  const [current, setCurrent] = useState(items)
  useEffect(() => {
    itemListeners.add(setCurrent)
    setCurrent(items)
    return () => {
      itemListeners.delete(setCurrent)
    }
  }, [])
  return current
}

/** Subscribes to active and un-dismissed session downloads for the floating header menu. */
export const useDownloadTray = (): DownloadTraySnapshot => {
  const [snapshot, setSnapshot] = useState(getDownloadTray)
  useEffect(() => {
    trayListeners.add(setSnapshot)
    setSnapshot(getDownloadTray())
    return () => {
      trayListeners.delete(setSnapshot)
    }
  }, [])
  return snapshot
}

/** Hides a finished download row from the floating header menu while keeping it on `/downloads`. */
export const dismissDownloadFromTray = (id: string) => {
  const target = items.find((entry) => entry.id === id)
  if (target && isDownloadActive(target)) return
  if (!trayIds.delete(id)) return
  publishTray()
}

/** Clears all finished rows from the floating header menu while preserving active downloads and `/downloads` history. */
export const dismissFinishedFromTray = () => {
  let changed = false
  for (const id of Array.from(trayIds)) {
    const target = items.find((entry) => entry.id === id)
    if (!target || !isDownloadActive(target)) {
      trayIds.delete(id)
      changed = true
    }
  }
  if (changed) publishTray()
}

/** Triggers a browser file save for a session-cached completed download by `id`. */
export const saveCompletedAgain = (id: string): boolean => {
  const item = items.find((entry) => entry.id === id)
  if (!item?.blobUrl) return false
  triggerBrowserSave(item.blobUrl, item.filename)
  updateItem(id, { saveState: 'saved' })
  return true
}

export const cancelDownload = async (id: string) => {
  const current = items.find((entry) => entry.id === id)
  if (!current || FINAL_STATUSES.has(current.status)) return
  cancels.get(id)?.abort()
  const remoteId = remoteIds.get(id)
  remoteIds.delete(id)
  updateItem(id, { status: 'cancelled' }, true)
  if (remoteId) {
    try {
      await (await startEngine()).cancelDownload(remoteId)
    } catch {}
  }
}

export const removeDownload = (id: string) => {
  const target = items.find((entry) => entry.id === id)
  if (!target) return
  if (!FINAL_STATUSES.has(target.status)) {
    void cancelDownload(id)
  }
  saveHistory(finished => finished.filter((entry) => entry.id !== id))
}

/** Clears finished (`completed`, `failed`, `cancelled`) entries from download history. */
export const clearCompletedDownloads = () => {
  // the list shows at most 100 with the running ones, so it may leave out some that are stored
  const cleared = new Set([...storedIds, ...items.filter((item) => !isDownloadActive(item)).map(({ id }) => id)])
  saveHistory(finished => finished.filter((entry) => !cleared.has(entry.id)))
}

/** Picks the default MP4 audio format (preferring AAC over multichannel codecs) for muxed video downloads. */
export const pickDefaultAudioForVideo = (
  audioFormats: readonly DownloadFormatOption[],
  trackId: string | undefined,
): DownloadFormatOption | undefined => {
  const trackPool = trackId ? audioFormats.filter((item) => item.audioTrackId === trackId) : []
  const scope = trackPool.length > 0 ? trackPool : audioFormats
  const aac = scope.filter((item) => item.container === 'm4a' && item.codec === 'AAC')
  const mp4 = aac.length > 0 ? aac : scope.filter((item) => item.container === 'm4a')
  const pool = mp4.length > 0 ? mp4 : scope
  return pool.find((item) => item.isOriginal) ?? pool[0]
}

type DownloadEngine = Pick<FrameApi, 'startDownload' | 'pollDownload' | 'cancelDownload'>

type DownloadRun = {
  id: string
  /** Aborts once the person cancels the download, which ends `pull` too. */
  signal: AbortSignal
  update: (patch: Partial<DownloadItem>) => void
  /** Hands `take` the stream's bytes in their order and waits for it, while the list tells how far it is. */
  pull: (
    api: DownloadEngine,
    options: StartDownloadOptions,
    take: (track: 'video' | 'audio', bytes: Uint8Array<ArrayBuffer>) => unknown,
    estimatedBytes?: number,
  ) => Promise<StartDownloadResult>
}

/** Lists a download while `run` does it, and after it with what `run` answers or how it failed. */
export const trackDownload = async (
  listed: Omit<DownloadItem, 'id' | 'status' | 'loadedBytes' | 'createdAt'>,
  run: (download: DownloadRun) => Promise<Partial<DownloadItem> & { sizeBytes: number }>,
  notify: (message: string) => void = (message) => showToast(message),
): Promise<DownloadItem> => {
  const id = `dl-${Date.now()}-${++nextSeq}`
  const initial: DownloadItem = { ...listed, id, status: 'starting', loadedBytes: 0, createdAt: Date.now() }
  trayIds.add(id)
  startedSeq += 1
  publishItems([initial, ...items])

  const cancel = new AbortController()
  cancels.set(id, cancel)
  const { signal } = cancel
  // what still comes in after a cancel changes nothing
  const update = (patch: Partial<DownloadItem>) => {
    if (!signal.aborted) updateItem(id, patch)
  }
  const pull: DownloadRun['pull'] = async (api, options, take, estimatedBytes) => {
    signal.throwIfAborted()
    const maxBytes = options.toDisk ? Infinity : MAX_DOWNLOAD_BYTES
    const started = await api.startDownload(options)
    remoteIds.set(id, started.downloadId)
    try {
      signal.throwIfAborted()
      const totalBytes = started.estimatedBytes ?? estimatedBytes
      update({ status: 'downloading', totalBytes })
      let receivedBytes = 0
      for (;;) {
        const poll = await api.pollDownload(started.downloadId)
        signal.throwIfAborted()
        for (const track of ['video', 'audio'] as const) {
          for (const buffer of poll[`${track}Chunks`]) {
            receivedBytes += buffer.byteLength
            await take(track, new Uint8Array(buffer))
          }
        }
        if (receivedBytes > maxBytes || poll.loadedBytes > maxBytes) throw new Error(MAX_DOWNLOAD_ERROR)
        update({ loadedBytes: poll.loadedBytes, totalBytes: poll.totalBytes ?? totalBytes })
        if (poll.error) throw new Error(poll.error)
        if (poll.done) return started
      }
    } catch (error) {
      void api.cancelDownload(started.downloadId).catch(() => {})
      throw error
    } finally {
      remoteIds.delete(id)
    }
  }

  try {
    const done = await run({ id, signal, update, pull })
    const completed: Partial<DownloadItem> = {
      status: 'completed',
      loadedBytes: done.sizeBytes,
      totalBytes: done.sizeBytes,
      completedAt: Date.now(),
      ...done,
    }
    updateItem(id, completed, true)
    notify(listed.kept ? `Kept in ${listed.kept}` : `Saved ${listed.filename}`)
    return items.find((entry) => entry.id === id) ?? { ...initial, ...completed }
  } catch (error) {
    // stored as cancelled when it was, and another tab may have removed it since
    if (signal.aborted) return items.find((entry) => entry.id === id) ?? { ...initial, status: 'cancelled' }
    const message = downloadError(error)
    updateItem(id, { status: 'failed', error: message }, true)
    notify(message === DOWNLOAD_INTERRUPTED ? message : `${initial.kept === 'FKN' ? 'Upload' : 'Download'} failed: ${message}`)
    return items.find((entry) => entry.id === id) ?? { ...initial, status: 'failed', error: message }
  } finally {
    cancels.delete(id)
  }
}

/** Runs a video or audio download through the engine frame and saves the finished file in the browser. */
export const startVideoDownload = (
  input: StartVideoDownloadInput,
  deps: {
    engine?: () => Promise<DownloadEngine>
    notify?: (message: string) => void
    saveFile?: (blobUrl: string, filename: string) => void
    mux?: typeof muxInWorker
  } = {},
): Promise<DownloadItem> => {
  const trim = input.trim && input.durationMs ? normalizeTrimRange(input.trim, input.durationMs) : input.trim
  const filename = sanitizeFilename(input.target.title, input.container, trim)
  const { engine = startEngine, saveFile = triggerBrowserSave, mux = muxInWorker } = deps

  return trackDownload({
    videoId: input.target.videoId,
    title: input.target.title,
    channelName: input.target.channelName ?? undefined,
    thumbnail: input.target.thumbnail ?? undefined,
    mode: input.mode,
    container: input.container,
    qualityLabel: input.qualityLabel,
    clipLabel: trim ? formatClipLabel(trim) : undefined,
    filename,
    totalBytes: input.estimatedBytes,
  }, async ({ id, signal, update, pull }) => {
    if (input.estimatedBytes !== undefined && input.estimatedBytes > MAX_DOWNLOAD_BYTES) {
      throw new Error(MAX_DOWNLOAD_ERROR)
    }
    const chunks = { video: [] as Uint8Array[], audio: [] as Uint8Array[] }
    const { mimeType } = await pull(await engine(), {
      videoId: input.target.videoId,
      mode: input.mode,
      videoKey: input.videoKey,
      audioKey: input.audioKey,
      ...(trim ? { startMs: trim.startMs, endMs: trim.endMs } : {}),
    }, (track, bytes) => chunks[track].push(bytes), input.estimatedBytes)

    let blob: Blob
    if (input.mode === 'audio' && (input.container === 'mp3' || input.container === 'wav')) {
      update({ status: 'converting', loadedBytes: 0, totalBytes: input.estimatedBytes })
      blob = await mux({ kind: input.container, audioChunks: chunks.audio, trim, mimeType }, signal,
        loadedBytes => update({ loadedBytes }))
    } else if (input.mode === 'video' || input.container === 'm4a' || trim) {
      update({ status: 'muxing' })
      await new Promise((resolve) => setTimeout(resolve, 0))
      signal.throwIfAborted()
      blob = await mux(
        input.mode === 'video'
          ? { kind: 'mp4', videoChunks: chunks.video, audioChunks: chunks.audio, trim, mimeType }
          : input.container === 'webm'
            ? { kind: 'webm-trim', audioChunks: chunks.audio, trim: trim!, mimeType }
            : { kind: 'm4a', audioChunks: chunks.audio, trim, mimeType },
        signal,
      )
    } else {
      blob = new Blob(chunks.audio as BlobPart[], { type: mimeType })
    }
    signal.throwIfAborted()
    if (blob.size === 0) throw new Error('youtube: downloaded file was empty')
    const blobUrl = URL.createObjectURL(blob)
    saveFile(blobUrl, filename)
    if (blob.size > MAX_CACHED_BLOB_BYTES) {
      blobRevokeTimers.set(id, setTimeout(() => {
        blobRevokeTimers.delete(id)
        try {
          URL.revokeObjectURL(blobUrl)
        } catch {}
      }, EPHEMERAL_BLOB_REVOKE_MS))
      return { sizeBytes: blob.size }
    }
    blobUrls.set(id, blobUrl)
    blobSizes.set(id, blob.size)
    evictOldBlobs(id)
    return { sizeBytes: blob.size, blobUrl, saveState: 'ready' }
  }, deps.notify)
}
