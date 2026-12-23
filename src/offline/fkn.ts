import type { StoredBlob } from '@fkn/lib/storage'

import type { KeptAbout } from './files'
import type { FknVideo } from './fkn-store'
import type { KeptVideo } from './store'

import { MediaSource } from '@banou/ponyfill'

import { trackDownload } from '../downloads/store'
import { startPlatform } from '../engine/platform'
import { BUSY, keepFiles, openFiles, whileKeeping } from './files'
import { fknVideos } from './fkn-store'

// for the reason in ../groups/sync-live, imported only once the platform has mounted FKN's frame
const fknStorage = async () => {
  await startPlatform()
  return import('@fkn/lib/storage')
}

const GONE = 'This video is no longer kept in FKN'
const REFUSALS: Record<string, string> = { 'quota': 'Not enough room in your FKN account', 'not-found': GONE }

/** `work`, with a line for a person in place of what FKN's storage says when it refuses. */
const asked = <Answer,>(work: Promise<Answer>) => work.catch((error: unknown): never => {
  throw new Error(REFUSALS[(error as { code?: string } | undefined)?.code ?? ''] ?? 'FKN did not answer, try again in a moment', { cause: error })
})

const listed = ({ videoId, title, channelName, quality }: Pick<FknVideo, 'videoId' | 'title' | 'channelName' | 'quality'>) => ({
  videoId,
  title,
  channelName,
  thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
  mode: quality ? 'video' as const : 'audio' as const,
  container: 'mp4' as const,
  qualityLabel: quality ?? 'Sound only',
  filename: '',
})

/** Copies a video kept on this device to FTube's storage on the FKN account, and lists the upload as a download meanwhile. */
export const keepInFkn = ({ id: videoId, title, channelName, quality }: KeptVideo) => trackDownload({
  ...listed({ videoId, title, channelName, quality }),
  kept: 'FKN',
}, async ({ signal, update }) => {
  const done = await whileKeeping(videoId, async () => {
    const files = await openFiles(videoId)
    const copy = new Blob(files)
    update({ status: 'downloading', totalBytes: copy.size })
    const { url, key } = await asked(fknStorage().then(({ put }) =>
      put(copy, { signal, onProgress: ({ loaded }) => update({ loadedBytes: loaded }) })))
    fknVideos.add({ id: url, key, videoId, title, channelName, quality, bytes: copy.size, files: files.map(({ name, size }) => [name, size]) })
    return { sizeBytes: copy.size }
  })
  if (!done) throw new Error(BUSY)
  return done
})

/** Keeps a video on this device out of its copy in FKN's storage, and lists it as a download meanwhile. */
export const keepFromFkn = (video: FknVideo) => trackDownload({
  ...listed(video),
  kept: 'FTube',
  totalBytes: video.bytes,
}, async ({ signal, update }) => {
  await keepFiles(video.videoId, async (create) => {
    const copy = await asked(fknStorage().then(({ get }) => get(video.id, video.key, { signal }))).catch((error: Error) => {
      if (error.message === GONE) fknVideos.remove(video.id)
      throw error
    })
    const files = new Map<string, StoredBlob>()
    let at = 0
    for (const [name, size] of video.files) files.set(name, copy.slice(at, at += size))
    const about = JSON.parse(new TextDecoder().decode(await asked(files.get('about.json')!.arrayBuffer()))) as KeptAbout
    files.delete('about.json')
    // another browser kept it, in what that one plays
    if (![about.video, about.audio].every(format => !format || MediaSource.isTypeSupported(format.mimeType))) {
      throw new Error('This browser cannot play this copy')
    }
    let loadedBytes = 0
    update({ status: 'downloading' })
    for (const [name, bytes] of files) {
      const file = await create(name)
      const reader = bytes.stream().getReader()
      for (;;) {
        const { done, value } = await asked(reader.read())
        if (done) break
        await file.write(value as Uint8Array<ArrayBuffer>)
        update({ loadedBytes: loadedBytes += value.byteLength })
      }
      await file.close()
    }
    signal.throwIfAborted()
    return { ...about, entry: { ...about.entry, keptAt: Date.now() } }
  })
  return { sizeBytes: video.bytes }
})

/** Deletes a copy in FKN's storage. */
export const removeFromFkn = async ({ id }: FknVideo) => {
  await asked(fknStorage().then(({ delete: remove }) => remove(id)))
  fknVideos.remove(id)
}
