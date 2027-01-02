import type { Page } from '@playwright/test'
import type { PlaybackSession, SegmentRequest } from '../../src/frame/protocol'

import { readFileSync } from 'node:fs'

import { installEngineHook } from './mock-engine'
import { useFramePlayback } from './mock-playback'

// Repeat a five-second fragment at the requested decode time. A real 12-hour seek then needs only one small file.
const file = readFileSync(new URL('fixtures/two-minutes.mp4', import.meta.url))
const first = file.indexOf('moof') - 4
const fragment = file.subarray(first, file.indexOf('moof', first + 8) - 4)
const decodeTime = fragment.indexOf('tfdt') + 8 // version 1, 64-bit baseMediaDecodeTime
const timescale = file.readUInt32BE(file.indexOf('mdhd') + 16)
const header = file.subarray(0, first).toString('base64')

/** Serve generated segments to the real Shaka player. A live source gains one segment every five seconds. */
export const installGeneratedStream = async (page: Page, {
  wait = 0, windowSeconds = 0, duration = 0, captions = false,
} = {}) => {
  await useFramePlayback(page)
  await installEngineHook(page, ({ wait, windowSeconds, duration, captions, header, part, timescale, decodeTime, manifests }) => {
    // Firefox 151 on Apple silicon rejects a 64 by 36 VP9 track in MediaCapabilities.
    const video = { key: '278:', itag: 278, mimeType: 'video/mp4; codecs="vp09.00.10.08"', bitrate: 1_000, width: 128, height: 72, qualityLabel: '72p', fps: 4 }
    const bytes = (base64: string) => Uint8Array.from(atob(base64), c => c.charCodeAt(0))
    const init = bytes(header)
    const media = bytes(part)
    const PART = 5_000
    const FIRST = windowSeconds ? windowSeconds / 5 : 4
    let openedAt = 0
    let anchorMs: number | undefined
    let listed = FIRST
    let messages = 0
    const newest = () => FIRST + 3 + Math.floor((Date.now() - openedAt) / PART)
    const manifestTo = async (last: number) => {
      const { buildLiveManifest, buildVodManifest, liveAnchor } = await import(new URL(manifests, location.href).href) as typeof import('../../src/frame/live-manifest')
      const formats = { videoFormats: [video], audioFormats: [], targetMs: PART }
      if (duration) return buildVodManifest({ ...formats, durationMs: duration * 1_000 })
      const nowMs = Date.now()
      anchorMs = liveAnchor(anchorMs, nowMs, (last + 1) * PART)
      return buildLiveManifest({
        ...formats, nowMs, anchorMs,
        windowStartMs: windowSeconds ? (last + 1 - FIRST) * PART : undefined,
        segments: Array.from({ length: last - FIRST + 1 }, (_, index) => ({ sequenceNumber: FIRST + index, startMs: (FIRST + index) * PART, durationMs: PART })),
      })
    }
    const until = (at: number) => new Promise(resolve => setTimeout(resolve, at - Date.now()))
    return {
      call: async ({ method, args, next }) => {
        if (method === 'watch' && windowSeconds) return { ...await next(...args) as object, isLive: true }
        if (method === 'liveChat' && windowSeconds) {
          if (messages) await until(Date.now() + 2_000)
          const id = String(++messages)
          const item = { id, kind: 'TEXT', text: id, runs: [{ text: id }], author: { id: 'UCviewer', name: 'Viewer' } }
          return { items: [item], cursor: id, view: 'TOP' }
        }
        if (method === 'openPlayback') {
          openedAt = Date.now()
          anchorMs = undefined
          listed = FIRST
          return {
            id: 'generated', durationMs: duration * 1_000, manifest: await manifestTo(FIRST), videoFormats: [video], audioFormats: [],
            selectedVideoKey: video.key, selectedAudioKey: '', storyboards: [], translationLanguages: [],
            captionTracks: captions ? [{ id: '.en', languageCode: 'en', label: 'English', auto: false, translatable: true }] : [],
            endScreen: [], isLive: !duration,
          } satisfies PlaybackSession
        }
        if (method === 'selectVideoFormat' && args[0] === 'generated') {
          if (args[1] !== video.key) throw new Error('Unknown generated video format')
          document.documentElement.dataset.selectedFormat = video.key
          return
        }
        if (method === 'liveManifest') {
          const playerMs = args[1] as number
          const aheadMs = (listed + 1) * PART - playerMs
          // As in the engine, a paused player needs no more segments until it seeks.
          if (aheadMs < 0) await until(Date.now() + 100)
          if (!playerMs || aheadMs < 3 * PART) listed = newest()
          ;(globalThis as { __listed?: () => void }).__listed?.()
          return manifestTo(listed)
        }
        if (method !== 'requestSegment') return next(...args)
        const { track, kind, generation, formatKey, sequenceNumber, startTimeMs } = args[0] as SegmentRequest
        const data = kind === 'init' ? init.slice() : media.slice()
        if (kind === 'media') {
          const n = duration ? Math.round(startTimeMs / PART) : sequenceNumber
          if (n === undefined || !Number.isSafeInteger(n) || n < 0) throw new Error('Missing or invalid stream sequence')
          if (!duration) await until(openedAt + Math.max(wait, (n - FIRST - 3) * PART))
          new DataView(data.buffer).setBigUint64(decodeTime, BigInt(n * 5 * timescale))
        }
        return { track, kind, generation, formatKey, mimeType: video.mimeType, elapsedMs: 0, end: false, data: data.buffer }
      },
    }
  }, { wait, windowSeconds, duration, captions, header, part: fragment.toString('base64'), timescale, decodeTime, manifests: '/src/frame/live-manifest.ts' })
}
