import type { Page } from '@playwright/test'
import type { PlaybackSession } from '../../src/frame/protocol'
import type { EngineHookOptions } from './mock-engine'

import { buildVodManifest, byRange } from '../../src/frame/live-manifest'
import { AUDIO, FILES, VIDEO } from './fixtures/kept-files'
import { installEngineHook } from './mock-engine'

export const SESSION: PlaybackSession = {
  id: 'stream',
  durationMs: 16_000,
  lengthSeconds: 17,
  manifest: buildVodManifest({ videoFormats: [VIDEO], audioFormats: [AUDIO], durationMs: 16_000 }, byRange),
  videoFormats: [VIDEO],
  audioFormats: [AUDIO],
  selectedVideoKey: VIDEO.key,
  selectedAudioKey: AUDIO.key,
  storyboards: [],
  captionTracks: [{ id: '.en', languageCode: 'en', label: 'English', auto: false, translatable: true }],
  translationLanguages: [],
  endScreen: [],
  isLive: false,
}

/** Answers every playback with the files of the kept video, for the real Shaka to play. Goes after `installMockPlayback`. */
export const installKeptPlayback = (page: Page, options?: EngineHookOptions) => installEngineHook(page, ({ session, files }) => {
  const bytes = (base64: string) => Uint8Array.from(atob(base64), char => char.charCodeAt(0)).buffer
  const media = { video: bytes(files.video), audio: bytes(files.audio) }
  return {
    call: ({ method, args, next }) => {
      if (method === 'openPlayback') return session
      if (method !== 'requestSegment') return next(...args)
      const { track, kind, generation, range } = args[0] as { track: 'video' | 'audio', kind: string, generation: number, range: { start: number, end?: number } }
      return { track, kind, generation, formatKey: '', mimeType: `${track}/mp4`, elapsedMs: 0, data: media[track].slice(range.start, (range.end ?? Infinity) + 1) }
    },
  }
}, { session: SESSION, files: FILES }, options)
