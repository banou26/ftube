import type { PlaybackApi, PlaybackSession } from '../frame/protocol'

import { startEngine } from '../engine/client'
import { buildVodManifest, byRange } from '../frame/live-manifest'
import { openFile, readAbout } from './files'
import { keptVideos } from './store'

/** Counts a kept video as watched on YouTube, for the history there and the Home feed, as opening its stream would. */
const countOnYoutube = async (id: string) => {
  if (!navigator.onLine) return
  const engine = await startEngine()
  const { id: session } = await engine.openPlayback(id, undefined, undefined, false, { prewarm: false })
  await engine.closePlayback(session)
}

/** What the player asks of a video, answered out of the files of one that is kept. Rejects when they are gone. */
export const openKept = async (id: string): Promise<{ api: PlaybackApi, thumbnail?: string }> => {
  const about = await readAbout(id)
  if (!about) {
    keptVideos.remove(id)
    throw new Error('This video is no longer kept')
  }
  const { durationMs, lengthSeconds, captions, thumbnail } = about
  const tracks = {
    video: about.video && { format: about.video, file: await openFile(id, 'video') },
    audio: { format: about.audio, file: await openFile(id, 'audio') },
  }
  const videoFormats = about.video ? [about.video] : []
  const audioFormats = [about.audio]
  const session: PlaybackSession = {
    id,
    durationMs,
    lengthSeconds,
    // YouTube rounds a length to whole seconds, and what lies past the manifest's never plays
    manifest: buildVodManifest({ videoFormats, audioFormats, durationMs: durationMs + 500 }, byRange),
    videoFormats,
    audioFormats,
    selectedVideoKey: about.video?.key ?? '',
    selectedAudioKey: about.audio.key,
    storyboards: [],
    captionTracks: captions.map(track => ({ ...track, standalone: true })),
    translationLanguages: [],
    endScreen: [],
    isLive: false,
  }
  const nothing = async () => {}

  return {
    thumbnail,
    api: {
      openPlayback: async () => {
        void countOnYoutube(id).catch(() => {})
        return session
      },
      requestSegment: async ({ generation, track, kind, range }) => {
        const { format, file } = tracks[track]!
        const { start, end = file.size } = range!
        const data = await file.slice(start, end + 1).arrayBuffer()
        return { generation, track, kind, formatKey: format.key, mimeType: format.mimeType, elapsedMs: 0, data }
      },
      captionCues: async (_session, trackId) =>
        (await openFile(id, `captions-${captions.findIndex(track => track.id === trackId)}`)).text(),
      liveManifest: () => Promise.reject(new Error('A kept video is not live')),
      endScreen: async () => [],
      selectVideoFormat: nothing,
      selectAudioFormat: nothing,
      cancelSegment: nothing,
      closePlayback: nothing,
    },
  }
}
