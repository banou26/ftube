import type { KeptAbout } from '../../../src/offline/files'

import { storage } from '@banou/ponyfill'
import { get, put, delete as remove } from '@fkn/lib/storage'
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'

import { cancelDownload, getDownloads } from '../../../src/downloads/store'
import { keepFiles, removeKept } from '../../../src/offline/files'
import { keepFromFkn, keepInFkn, removeFromFkn } from '../../../src/offline/fkn'
import { fknVideos } from '../../../src/offline/fkn-store'
import { keptVideos } from '../../../src/offline/store'
import { fakeDevice } from './device'

vi.mock('../../../src/components/ui/toast', () => ({ showToast: vi.fn() }))
vi.mock('../../../src/engine/client', () => ({ startEngine: vi.fn() }))
vi.mock('../../../src/engine/platform', () => ({ startPlatform: async () => ({}) }))
vi.mock('@fkn/lib/storage', () => ({ get: vi.fn(), put: vi.fn(), delete: vi.fn() }))
vi.mock('@banou/ponyfill', () => ({
  MediaSource: { isTypeSupported: (type: string) => type !== 'video/av1' },
  storage: { getDirectory: vi.fn(), persist: vi.fn(async () => true) },
}))

const ABOUT = {
  entry: { id: 'v', title: 'A video', channelName: 'Someone', quality: '720p', bytes: 5, keptAt: 1 },
  durationMs: 1_000,
  video: { mimeType: 'video/mp4' },
  audio: { mimeType: 'audio/webm' },
  captions: [{ id: '.en' }],
  thumbnail: 'data:image/large',
} as unknown as KeptAbout

const refused = (code: string) => Object.assign(new Error('storage: its own words'), { code })
const only = <Item,>(items: readonly Item[]) => {
  expect(items).toHaveLength(1)
  return items[0]!
}

let device: ReturnType<typeof fakeDevice>
// FKN's storage: the bytes of each object and the key that opens it
const objects = new Map<string, { blob: Blob, key: string }>()

const keep = async (more: object = {}) => {
  const about = { ...ABOUT, ...more }
  await keepFiles('v', async (create) => {
    for (const [name, part] of [['video', new Uint8Array([1, 2, 3])], ['audio', new Uint8Array([4, 5])], ['captions-0', 'WEBVTT']] as const) {
      const file = await create(name)
      await file.write(part)
      await file.close()
    }
    return about
  })
  return about.entry
}

beforeEach(() => {
  objects.clear()
  device = fakeDevice()
  vi.stubGlobal('navigator', { locks: device.locks })
  vi.mocked(put).mockImplementation(async (data, { onProgress } = {}) => {
    const blob = new Blob([await (data as Blob).arrayBuffer()])
    const url = `https://cdn.fkn.app/${objects.size}`
    onProgress?.({ loaded: 1, total: blob.size })
    objects.set(url, { blob, key: `key of ${url}` })
    return { url, key: `key of ${url}`, size: blob.size, status: 'ready', created: 1 }
  })
  vi.mocked(get).mockImplementation(async (url, key) => {
    const object = objects.get(url)
    if (object?.key !== key) throw refused('not-found')
    return object.blob as never
  })
  vi.mocked(remove).mockImplementation(async url => void objects.delete(url))
})
afterEach(() => {
  for (const { id } of fknVideos.all()) fknVideos.remove(id)
  for (const { id } of keptVideos.all()) keptVideos.remove(id)
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it('copies a kept video to FKN and brings it back to another device, byte for byte', async () => {
  const entry = await keep()
  const before = await device.read('v')
  expect(before).toEqual({ 'video': [1, 2, 3], 'audio': [4, 5], 'captions-0': 'WEBVTT', 'about.json': ABOUT })
  const size = 11 + JSON.stringify(ABOUT).length
  expect(await keepInFkn(entry)).toMatchObject({ status: 'completed', kept: 'FKN', mode: 'video', qualityLabel: '720p', sizeBytes: size, totalBytes: size })
  const copy = only(fknVideos.all())
  expect(copy).toEqual({
    id: 'https://cdn.fkn.app/0', key: 'key of https://cdn.fkn.app/0', videoId: 'v', title: 'A video', channelName: 'Someone', quality: '720p',
    bytes: size, files: [['video', 3], ['audio', 2], ['captions-0', 6], ['about.json', size - 11]], updatedAt: expect.any(Number) as number,
  })

  await removeKept('v')
  expect(device.ids()).toEqual([])
  expect(await keepFromFkn(copy)).toMatchObject({ status: 'completed', kept: 'FTube', sizeBytes: size })
  const now = { ...ABOUT.entry, keptAt: expect.any(Number) as number }
  expect(await device.read('v')).toEqual({ ...before, 'about.json': { ...ABOUT, entry: now } })
  expect(only(keptVideos.all())).toEqual(now)
  expect(only(keptVideos.all()).keptAt).toBeGreaterThan(1)
  // asked once as it was kept here, and once as it came back
  expect(storage.persist).toHaveBeenCalledTimes(2)

  await removeFromFkn(copy)
  expect([fknVideos.all(), objects.size, device.ids()]).toEqual([[], 0, ['v']])
})

it('says why FKN takes or gives nothing, and drops a copy that is gone there', async () => {
  const entry = await keep()
  for (const [code, line] of [['quota', 'Not enough room in your FKN account'], ['unavailable', 'FKN did not answer, try again in a moment']] as const) {
    vi.mocked(put).mockRejectedValueOnce(refused(code))
    expect(await keepInFkn(entry)).toMatchObject({ status: 'failed', error: line })
  }
  expect(fknVideos.all()).toEqual([])

  await keepInFkn(entry)
  const copy = only(fknVideos.all())
  await removeKept('v')
  // the connection goes in the middle of the first file
  const { blob } = objects.get(copy.id)!
  const cut = () => new ReadableStream({
    start: controller => controller.enqueue(new Uint8Array([1])),
    pull: () => Promise.reject(refused('unavailable')),
  }, { highWaterMark: 0 })
  vi.mocked(get).mockResolvedValueOnce({ slice: (from: number, to: number) => ({ stream: cut, arrayBuffer: () => blob.slice(from, to).arrayBuffer() }) } as never)
  expect(await keepFromFkn(copy)).toMatchObject({ status: 'failed', error: 'FKN did not answer, try again in a moment' })
  expect(device.begun.at(-1)).toEqual({ name: 'video', state: 'aborted' })
  expect([device.ids(), keptVideos.all(), fknVideos.all()]).toEqual([[], [], [copy]])

  vi.mocked(remove).mockRejectedValueOnce(refused('unavailable'))
  await expect(removeFromFkn(copy)).rejects.toThrow('FKN did not answer, try again in a moment')
  expect(fknVideos.all()).toEqual([copy])

  objects.clear()
  expect(await keepFromFkn(copy)).toMatchObject({ status: 'failed', error: 'This video is no longer kept in FKN' })
  expect(fknVideos.all()).toEqual([])
})

it('leaves a copy alone that this browser cannot play, or that was cancelled on its way', async () => {
  await keepInFkn(await keep({ video: { mimeType: 'video/av1' } }))
  const copy = only(fknVideos.all())
  await removeKept('v')
  device.begun.length = 0
  expect(await keepFromFkn(copy)).toMatchObject({ status: 'failed', error: 'This browser cannot play this copy' })
  expect(device.begun).toEqual([])
  await removeFromFkn(copy)

  const entry = await keep()
  await keepInFkn(entry)
  await removeKept('v')
  let given: AbortSignal | undefined
  vi.mocked(get).mockImplementationOnce(async (url, _key, { signal } = {}) => {
    given = signal
    void cancelDownload(getDownloads()[0]!.id)
    return objects.get(url)!.blob as never
  })
  expect(await keepFromFkn(only(fknVideos.all()))).toMatchObject({ status: 'cancelled' })
  expect(given?.aborted).toBe(true)
  expect([device.ids(), keptVideos.all()]).toEqual([[], []])

  // the same goes for an upload, whose signal frees what FKN had reserved for it
  await keep()
  vi.mocked(put).mockImplementationOnce(async (_data, { signal } = {}) => {
    void cancelDownload(getDownloads()[0]!.id)
    signal!.throwIfAborted()
    return undefined as never
  })
  expect(await keepInFkn(entry)).toMatchObject({ status: 'cancelled' })
  expect(fknVideos.all()).toHaveLength(1)
})

it('waits for nobody who works on the same video', async () => {
  const entry = await keep()
  device.hold('v')
  expect(await keepInFkn(entry)).toMatchObject({ status: 'failed', error: 'Still busy with this video, try again in a moment' })
  expect(put).not.toHaveBeenCalled()
})
