import type { CaptionTrack } from '../frame/captions'
import type { PlaybackFormat } from '../frame/protocol'
import type { SourceWatchMeta } from '../sources/types'
import type { KeptVideo } from './store'

import { storage } from '@banou/ponyfill'

import { keptVideos } from './store'

/** What `about.json` says of a kept video. Beside it are the files `video` and `audio`, and a `captions-<n>` per track. */
export type KeptAbout = {
  entry: KeptVideo
  durationMs: number
  /** Not there for a video kept with its sound alone. */
  video?: PlaybackFormat
  audio: PlaybackFormat
  captions: CaptionTrack[]
  watch?: SourceWatchMeta
  /** A picture of the video, as a data URL. */
  thumbnail?: string
}

/**
 * Whether a video can be kept here. Not on an iPhone or iPad, the only touch screens with `standalone`: it was not tried
 * on one yet.
 */
export const canKeep = () =>
  typeof FileSystemFileHandle === 'function' && 'createWritable' in FileSystemFileHandle.prototype
  && 'locks' in navigator && !('standalone' in navigator && navigator.maxTouchPoints > 0)

const folders = async () => (await storage.getDirectory()).getDirectoryHandle('kept', { create: true })

const folder = async (id: string) => (await folders()).getDirectoryHandle(id, { create: true })

/** A file of the video `id` that takes bytes as they come, and is there once it is closed. */
export const createFile = async (id: string, name: string) => {
  const file = await (await folder(id)).getFileHandle(name, { create: true })
  return file.createWritable()
}

export const writeText = async (id: string, name: string, text: string) => {
  const file = await createFile(id, name)
  await file.write(text)
  await file.close()
}

export const openFile = async (id: string, name: string) => {
  const file = await (await (await folders()).getDirectoryHandle(id)).getFileHandle(name)
  return file.getFile()
}

/** Undefined for a video that is not kept, or not whole: `about.json` is written last. */
export const readAbout = async (id: string): Promise<KeptAbout | undefined> => {
  try {
    return JSON.parse(await (await openFile(id, 'about.json')).text()) as KeptAbout
  } catch {
    return undefined
  }
}

export const finishKept = async (about: KeptAbout) => {
  await writeText(about.entry.id, 'about.json', JSON.stringify(about))
  keptVideos.add(about.entry)
}

// Firefox refuses a private window the folder itself
const removeFiles = (id: string) => folders().then(kept => kept.removeEntry(id, { recursive: true })).catch(() => {})

export const removeKept = async (id: string) => {
  await removeFiles(id)
  keptVideos.remove(id)
}

/** Runs `keep` while no tab keeps the video `id` already, and answers undefined when one does. */
export const whileKeeping = async <Result,>(id: string, keep: () => Promise<Result>): Promise<Result | undefined> =>
  navigator.locks.request(`ftube-kept:${id}`, { ifAvailable: true }, lock => lock ? keep() : undefined)

/**
 * Brings the list in line with the files. A browser short of room may have cleared both, or one of them, and a tab closed
 * while it kept a video leaves a part of it behind.
 */
export const tidyKept = async () => {
  for await (const id of (await folders()).keys()) {
    if (keptVideos.find(id)) continue
    await whileKeeping(id, async () => {
      const about = await readAbout(id)
      if (about) keptVideos.add(about.entry)
      else await removeFiles(id)
    })
  }
  for (const { id } of keptVideos.all()) if (!await readAbout(id)) keptVideos.remove(id)
}
