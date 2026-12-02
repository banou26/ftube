import type { PageBackgroundImageStatus } from './background'

import { useEffect, useState } from 'preact/hooks'

import { ALLOWED_BACKGROUND_IMAGE_MIME_TYPES, MAX_BACKGROUND_IMAGE_BYTES } from './background'

const DB_NAME = 'ftube-backgrounds'
const DB_VERSION = 1
const STORE_NAME = 'images'

const ALLOWED_SET = new Set<string>([...ALLOWED_BACKGROUND_IMAGE_MIME_TYPES, 'image/jpg'])

type StoredBackgroundRecord = {
  id: string
  bytes?: ArrayBuffer
  blob?: Blob
  name: string
  mimeType: string
  savedAt: number
}

export type CachedBackgroundImage = {
  status: PageBackgroundImageStatus
  url?: string
  blob?: Blob
  name?: string
}

const cache = new Map<string, CachedBackgroundImage>()
const inflight = new Map<string, symbol>()
const listeners = new Set<() => void>()

const emit = () => {
  for (const listener of listeners) listener()
}

const generateId = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `bg-${crypto.randomUUID()}`
  }
  return `bg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

const openBackgroundDb = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this environment'))
      return
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Failed to open background storage'))
  })

const idbGet = async (id: string): Promise<StoredBackgroundRecord | undefined> => {
  const db = await openBackgroundDb()
  try {
    return await new Promise<StoredBackgroundRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly')
      const req = tx.objectStore(STORE_NAME).get(id)
      req.onsuccess = () => resolve(req.result as StoredBackgroundRecord | undefined)
      req.onerror = () => reject(req.error ?? new Error('Failed to read background image'))
    })
  } finally {
    db.close()
  }
}

const idbPutAndPrune = async (record: StoredBackgroundRecord, pruneOthers: boolean): Promise<void> => {
  const db = await openBackgroundDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      const store = tx.objectStore(STORE_NAME)
      if (pruneOthers) {
        const keysReq = store.getAllKeys()
        keysReq.onsuccess = () => {
          for (const key of keysReq.result) {
            if (key !== record.id) store.delete(key)
          }
          store.put(record)
        }
      } else {
        store.put(record)
      }
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error('Failed to save background image'))
      tx.onabort = () => reject(tx.error ?? new Error('Background save aborted'))
    })
  } finally {
    db.close()
  }
}

const idbDelete = async (id: string): Promise<void> => {
  const db = await openBackgroundDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      tx.objectStore(STORE_NAME).delete(id)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error('Failed to delete background image'))
    })
  } finally {
    db.close()
  }
}

/** Identifies PNG, JPEG, or WebP from file magic bytes, returning undefined for other formats. */
export const detectAllowedImageMime = (bytes: Uint8Array): (typeof ALLOWED_BACKGROUND_IMAGE_MIME_TYPES)[number] | undefined => {
  if (
    bytes.length >= 8
    && bytes[0] === 0x89
    && bytes[1] === 0x50
    && bytes[2] === 0x4e
    && bytes[3] === 0x47
    && bytes[4] === 0x0d
    && bytes[5] === 0x0a
    && bytes[6] === 0x1a
    && bytes[7] === 0x0a
  ) {
    return 'image/png'
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg'
  }
  if (
    bytes.length >= 12
    && bytes[0] === 0x52
    && bytes[1] === 0x49
    && bytes[2] === 0x46
    && bytes[3] === 0x46
    && bytes[8] === 0x57
    && bytes[9] === 0x45
    && bytes[10] === 0x42
    && bytes[11] === 0x50
  ) {
    return 'image/webp'
  }
  return undefined
}

const decodeImageBlob = async (blob: Blob): Promise<void> => {
  if (typeof URL === 'undefined' || typeof Image === 'undefined') {
    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(blob)
      try {
        if (bitmap.width <= 0 || bitmap.height <= 0) throw new Error('Image has empty dimensions')
      } finally {
        bitmap.close()
      }
      return
    }
    throw new Error('Image decoder is unavailable')
  }
  const url = URL.createObjectURL(blob)
  try {
    const img = new Image()
    await new Promise<void>((resolve, reject) => {
      img.onload = () => {
        if (img.naturalWidth > 0 && img.naturalHeight > 0) resolve()
        else reject(new Error('Image has empty dimensions'))
      }
      img.onerror = () => reject(new Error('Image could not be decoded'))
      img.src = url
    })
    if (typeof img.decode === 'function') {
      await img.decode()
    }
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Validates MIME type, size bounds, container header, and real bitmap decode for an uploaded image. */
export const validateAndDecodeBackgroundImage = async (
  file: Blob & { type?: string },
): Promise<{ ok: true, mimeType: string } | { ok: false, error: string }> => {
  const declaredType = typeof file.type === 'string' ? file.type.toLowerCase() : ''
  if (declaredType && !ALLOWED_SET.has(declaredType)) {
    return { ok: false, error: 'Choose a PNG, JPEG, or WebP image file.' }
  }
  if (file.size <= 0) {
    return { ok: false, error: 'Selected image file is empty.' }
  }
  if (file.size > MAX_BACKGROUND_IMAGE_BYTES) {
    return { ok: false, error: 'Image must be 20 MB or smaller.' }
  }
  let head: Uint8Array
  try {
    head = new Uint8Array(await file.slice(0, 16).arrayBuffer())
  } catch {
    return { ok: false, error: 'Could not read the selected image file.' }
  }
  const detectedMime = detectAllowedImageMime(head)
  if (!detectedMime) {
    return { ok: false, error: 'File does not contain a valid PNG, JPEG, or WebP image.' }
  }
  try {
    await decodeImageBlob(file)
  } catch {
    return { ok: false, error: 'Image could not be decoded. Keep or choose a valid image.' }
  }
  return { ok: true, mimeType: detectedMime }
}

const setCacheReady = (id: string, blob: Blob, name: string, prunePrevious: boolean): string => {
  if (prunePrevious) {
    for (const oldId of inflight.keys()) {
      if (oldId !== id) inflight.delete(oldId)
    }
    for (const entry of cache.values()) {
      if (entry.url) URL.revokeObjectURL(entry.url)
    }
    cache.clear()
  } else {
    const prev = cache.get(id)
    if (prev?.url) URL.revokeObjectURL(prev.url)
  }
  const url = URL.createObjectURL(blob)
  cache.set(id, { status: 'ready', url, blob, name })
  emit()
  return url
}

/** Validates, decodes, persists in local IndexedDB, and activates a new uploaded background image. */
export const saveBackgroundImage = async (
  file: File,
): Promise<{ ok: true, id: string, name: string, url: string } | { ok: false, error: string }> => {
  const checked = await validateAndDecodeBackgroundImage(file)
  if (!checked.ok) return checked

  let bytes: ArrayBuffer
  try {
    bytes = await file.arrayBuffer()
  } catch {
    return { ok: false, error: 'Could not read image bytes from the selected file.' }
  }

  const id = generateId()
  const name = file.name.trim() || 'Background image'
  const record: StoredBackgroundRecord = {
    id,
    bytes,
    name,
    mimeType: checked.mimeType,
    savedAt: Date.now(),
  }
  try {
    await idbPutAndPrune(record, true)
  } catch {
    return { ok: false, error: 'Could not save image to browser storage.' }
  }
  const storedBlob = new Blob([bytes], { type: checked.mimeType })
  const url = setCacheReady(id, storedBlob, name, true)
  return { ok: true, id, name, url }
}

/** Restores a previously cached background image blob after an Undo action. */
export const restoreBackgroundImageBlob = async (
  id: string,
  blob: Blob,
  name: string,
): Promise<boolean> => {
  const checked = await validateAndDecodeBackgroundImage(blob)
  if (!checked.ok) return false
  let bytes: ArrayBuffer
  try {
    bytes = await blob.arrayBuffer()
    await idbPutAndPrune({
      id,
      bytes,
      name,
      mimeType: checked.mimeType,
      savedAt: Date.now(),
    }, false)
  } catch {
    return false
  }
  setCacheReady(id, new Blob([bytes], { type: checked.mimeType }), name, false)
  return true
}

/** Removes a stored background image from local memory and IndexedDB. */
export const deleteBackgroundImage = async (id: string | undefined): Promise<void> => {
  if (!id) return
  const existing = cache.get(id)
  if (existing?.url) URL.revokeObjectURL(existing.url)
  cache.delete(id)
  inflight.delete(id)
  emit()
  await idbDelete(id).catch(() => {})
}

/** Invalidates the in-memory image cache so changes to IndexedDB are re-read cleanly. */
export const invalidateBackgroundImageCache = (id?: string) => {
  if (id) {
    const existing = cache.get(id)
    if (existing?.url) URL.revokeObjectURL(existing.url)
    cache.delete(id)
    inflight.delete(id)
  } else {
    for (const entry of cache.values()) {
      if (entry.url) URL.revokeObjectURL(entry.url)
    }
    cache.clear()
    inflight.clear()
  }
  emit()
}

const ensureLoaded = (id: string) => {
  if (cache.has(id) || inflight.has(id)) return
  const token = Symbol(id)
  inflight.set(id, token)
  void (async () => {
    try {
      const record = await idbGet(id)
      if (inflight.get(id) !== token) return
      const mimeType = record?.mimeType || 'image/png'
      const recordBlob = record?.bytes instanceof ArrayBuffer || ArrayBuffer.isView(record?.bytes)
        ? new Blob([record.bytes], { type: mimeType })
        : record?.blob instanceof Blob
          ? record.blob
          : undefined
      if (!record || !recordBlob) {
        cache.set(id, { status: 'missing' })
        emit()
        return
      }
      const valid = await validateAndDecodeBackgroundImage(recordBlob)
      if (inflight.get(id) !== token) return
      if (!valid.ok) {
        cache.set(id, { status: 'missing' })
        emit()
        return
      }
      setCacheReady(id, recordBlob, record.name, false)
    } catch {
      if (inflight.get(id) !== token) return
      cache.set(id, { status: 'missing' })
      emit()
    } finally {
      if (inflight.get(id) === token) inflight.delete(id)
    }
  })()
}

/** Subscribes to and loads an uploaded background image by ID, falling back to `missing` when unavailable. */
export const useBackgroundImage = (imageId: string | undefined): CachedBackgroundImage => {
  const [, setTick] = useState(0)

  useEffect(() => {
    const onUpdate = () => setTick(t => t + 1)
    listeners.add(onUpdate)
    if (imageId) ensureLoaded(imageId)
    return () => {
      listeners.delete(onUpdate)
    }
  }, [imageId])

  if (!imageId) return { status: 'idle' }
  const entry = cache.get(imageId)
  if (!entry) {
    ensureLoaded(imageId)
    return { status: 'loading' }
  }
  return entry
}
