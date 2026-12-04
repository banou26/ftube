import type { DownloadPollResult, FrameApi, FrameProgress, FrameRequest, FrameResponse, SegmentEnvelope } from './protocol'

import type { YoutubeClient } from '../sources/youtube'

import type { CaptionSource } from './captions'
import type { PlaybackEntry } from './playback'

import { createYoutubeSource } from '../sources/youtube'
import { json3ToWebVtt, signedTextUrl, timedTextUrl } from './captions'
import { cancelAllDownloadSessions, cancelDownloadSession, getDownloadFormats, pollDownloadSession, startDownloadSession } from './download'
import { parseEndScreen } from './end-screen'
import { anonymousCueTracks, catalogInnertube, hasSessionCookie, prefetchInitialPlayerResponse, warmPlaybackResources, youtubeFetch } from './innertube'
import { buildLiveManifest, liveAnchor, timelineEndMs } from './live-manifest'
import { openLiveManifest } from './live-open'
import { cancelPlaybackRequest, cancelTrackMediaRequests, closePlaybackEntry, isCancellation, openPlaybackEntry, requestPlaybackSegment } from './playback'
import { resetIdentity } from './identity'
import { isFrameMethod } from './protocol'
import { FRAME_METHODS } from './protocol'

const sessions = new Map<string, PlaybackEntry>()
let sessionId = 0

const LIVE_REFRESH_WAIT_MS = 2_000

// watch-page caption addresses are marked `exp=xpe` and answer 200 with an empty body; ANDROID_VR's serve real json3
const cueSourcesFor = async (entry: PlaybackEntry) => {
  entry.cueSources ??= anonymousCueTracks(entry.videoId).catch((error) => {
    entry.cueSources = undefined
    throw error
  })
  return entry.cueSources
}

const cueSourceFor = async (entry: PlaybackEntry, track: CaptionSource) => {
  const sources = await cueSourcesFor(entry)
  const match = sources.find((source) => source.id === track.id)
    ?? sources.find((source) => source.languageCode === track.languageCode && source.auto === track.auto)
    ?? sources.find((source) => source.languageCode === track.languageCode)
  if (!match) throw new Error(`youtube: caption track ${track.id} has no servable address`)
  return match
}

/* the anchor is carried on the entry rather than recomputed, so every refresh hangs off the same presentation zero, and
   so is the window's start: a refreshed session knows none until it is answered, and a narrower window drops the
   playhead of a viewer watching behind the edge to the window's new start */
const liveManifestFor = (entry: PlaybackEntry) => {
  const player = entry.player
  const segments = player.liveSegments
  const nowMs = Date.now()
  const endMs = timelineEndMs(segments)
  if (endMs === undefined) return undefined
  entry.liveAnchorMs = liveAnchor(entry.liveAnchorMs, nowMs, endMs)
  entry.liveWindowStartMs = player.liveWindowStartMs ?? entry.liveWindowStartMs
  return buildLiveManifest({
    videoFormats: player.videoFormats,
    audioFormats: player.audioFormats,
    targetMs: player.targetDurationMs,
    segments,
    nowMs,
    anchorMs: entry.liveAnchorMs,
    windowStartMs: entry.liveWindowStartMs,
  })
}

const buildApi = (): FrameApi => {
  const { id: _sourceId, ...sourceApi } = createYoutubeSource({
    fetch: youtubeFetch,
    createClient: () => catalogInnertube() as unknown as Promise<YoutubeClient>,
    signedIn: hasSessionCookie,
    onShortsSeed: (videoId) => {
      void prefetchInitialPlayerResponse(videoId).catch(() => {})
    },
  })
  return {
    ...sourceApi,
    resetIdentity,
    prefetchPlayback: async (videoId, playerParams) => {
      void prefetchInitialPlayerResponse(videoId, playerParams).catch(() => {})
    },
    warmPlayback: async () => {
      warmPlaybackResources()
    },
    openPlayback: async (videoId, maxHeight, playerParams, stableVolume, options) => {
      const id = `playback:${++sessionId}`
      const { source, entry } = options !== undefined
        ? await openPlaybackEntry(videoId, maxHeight, playerParams, stableVolume, options)
        : await openPlaybackEntry(videoId, maxHeight, playerParams, stableVolume)
      let manifest: string
      try {
        manifest = source.isLive
          ? await openLiveManifest(entry.player, { sessionId: id, videoId, manifestFor: () => liveManifestFor(entry) })
          : entry.player.manifest
      } catch (error) {
        closePlaybackEntry(entry)
        throw error
      }
      const player = entry.player
      sessions.set(id, entry)
      return {
        id,
        durationMs: player.durationMs,
        manifest,
        videoFormats: player.videoFormats,
        audioFormats: player.audioFormats,
        selectedVideoKey: player.videoFormat.key,
        selectedAudioKey: player.audioFormat.key,
        storyboards: source.storyboards,
        captionTracks: entry.captions.map(({ url: _url, ...track }) => track),
        translationLanguages: entry.translations,
        endScreen: source.endScreen,
        playerParams: source.playerParams,
        isLive: source.isLive,
      }
    },
    // the page an intent prefetch read for the click, which a card's playback neither uses nor drops
    endScreen: async (videoId) => parseEndScreen(await prefetchInitialPlayerResponse(videoId)),
    requestSegment: async (request, progress: (phase: string) => void = () => {}) => {
      const entry = sessions.get(request.sessionId)
      if (!entry) throw new Error(`youtube: unknown playback session ${request.sessionId}`)
      return requestPlaybackSegment(entry, request, progress)
    },
    liveManifest: async (id) => {
      const entry = sessions.get(id)
      if (!entry) throw new Error(`youtube: unknown playback session ${id}`)
      entry.player.startLivePump()
      const deadline = Date.now() + LIVE_REFRESH_WAIT_MS
      for (;;) {
        const manifest = liveManifestFor(entry)
        if (manifest) {
          entry.lastLiveManifest = manifest
          return manifest
        }
        if (Date.now() > deadline) break
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      if (entry.lastLiveManifest) return entry.lastLiveManifest
      throw new Error(`youtube: live session ${id} has no delivered segments`)
    },
    captionCues: async (id, trackId, translateTo) => {
      const entry = sessions.get(id)
      if (!entry) throw new Error(`youtube: unknown playback session ${id}`)
      const track = entry.captions.find((candidate) => candidate.id === trackId)
      if (!track) throw new Error(`youtube: unknown caption track ${trackId}`)
      if (translateTo && (!track.translatable || !entry.translations.some((language) => language.languageCode === translateTo))) {
        throw new Error(`youtube: no Auto-translate into ${translateTo}`)
      }
      const subject = translateTo ? 'Auto-translate' : `caption track ${trackId}`
      let primaryFailure: unknown
      try {
        const source = await cueSourceFor(entry, track)
        const response = await youtubeFetch(timedTextUrl(source.url, translateTo))
        if (response.ok) {
          const body = await response.text()
          if (body) return json3ToWebVtt(body)
        } else {
          primaryFailure = new Error(`youtube: ${subject} answered ${response.status}`)
        }
      } catch (error) {
        primaryFailure = error
      }
      const fallback = await youtubeFetch(signedTextUrl(track.url, await entry.mint(), translateTo))
      if (!fallback.ok) throw new Error(`youtube: ${subject} answered ${fallback.status}`)
      const body = await fallback.text()
      if (body) return json3ToWebVtt(body)
      if (primaryFailure instanceof Error) throw primaryFailure
      throw new Error(`youtube: ${subject} was answered with no cues`)
    },
    cancelSegment: async (id, requestId) => {
      const entry = sessions.get(id)
      if (entry) cancelPlaybackRequest(entry, requestId)
    },
    selectVideoFormat: async (id, key) => {
      const entry = sessions.get(id)
      if (!entry) throw new Error(`youtube: unknown playback session ${id}`)
      cancelTrackMediaRequests(entry, 'video', key)
      if (entry.player.videoFormat.key !== key) entry.player.cancelHarvest()
      const run = entry.chain.then(() => {
        if (entry.closed) throw new Error(`youtube: unknown playback session ${id}`)
        entry.player.selectVideoFormat(key)
      })
      entry.chain = run.catch(() => {})
      entry.serial = entry.chain
      await run
    },
    selectAudioFormat: async (id, key) => {
      const entry = sessions.get(id)
      if (!entry) throw new Error(`youtube: unknown playback session ${id}`)
      const run = entry.chain.then(() => {
        if (entry.closed) throw new Error(`youtube: unknown playback session ${id}`)
        entry.player.selectAudioFormat(key)
      })
      entry.chain = run.catch(() => {})
      entry.serial = entry.chain
      await run
    },
    closePlayback: async (id) => {
      const entry = sessions.get(id)
      if (!entry) return
      closePlaybackEntry(entry)
      sessions.delete(id)
    },
    downloadFormats: (videoId) => getDownloadFormats(videoId),
    startDownload: (options) => startDownloadSession(options),
    pollDownload: (downloadId) => pollDownloadSession(downloadId),
    cancelDownload: async (downloadId) => {
      cancelDownloadSession(downloadId)
    },
  } satisfies FrameApi
}

let defaultApi: FrameApi | undefined
const portApi = () => (defaultApi ??= buildApi())

// a refused stream fails every later segment request of its playback with the same error, which is logged once
let lastLogged: unknown

const logFailure = (method: string, error: unknown) => {
  if (isCancellation(error) || error === lastLogged) return
  lastLogged = error
  console.error(`yt-client: ${method} failed`, error)
}

const dispatch = async (request: FrameRequest, progress: (phase: string) => void) => {
  const target = portApi()
  // only requestSegment takes the progress callback: its RPC heartbeat is what keeps the app realm's inactivity deadline from firing mid-download
  if (request.method === 'requestSegment') return target.requestSegment(request.args[0], progress)
  if (!isFrameMethod(request.method)) throw new Error(`yt-client: unknown frame method ${String(request.method)}`)
  return (target[request.method] as (...args: unknown[]) => Promise<unknown>)(...request.args)
}

/** Cancels active playback and download sessions when resetting the in-process engine. */
export const closeEngineSessions = () => {
  for (const entry of sessions.values()) closePlaybackEntry(entry)
  sessions.clear()
  cancelAllDownloadSessions()
}

/**
 * Serves the FrameApi directly in-process with zero MessagePort serialization or buffer transfers, recording the same
 * diagnostics (`data-frame-api`, error logs) as the port transport.
 */
export const createDirectFrameApi = (): FrameApi => {
  const target = buildApi()
  return Object.fromEntries(
    FRAME_METHODS.map((method) => [method, (...args: unknown[]) => {
      document.documentElement.dataset.frameApi = method
      const run = method === 'requestSegment'
        ? target.requestSegment(args[0] as Parameters<FrameApi['requestSegment']>[0], args[1] as ((phase: string) => void) | undefined)
        : (target[method] as (...params: unknown[]) => Promise<unknown>)(...args)
      return run.then(
        (result) => {
          document.documentElement.dataset.frameApi = `${method}:done`
          return result
        },
        (error: unknown) => {
          document.documentElement.dataset.frameApi = `${method}:error`
          logFailure(method, error)
          throw error
        },
      )
    }]),
  ) as FrameApi
}

/**
 * Serves the FrameApi on `port`, the one ENGINE_READY hands the app realm, and answers how to end it: the port closes,
 * and so does every playback open in the engine.
 */
export const connect = (port: MessagePort) => {
  port.addEventListener('message', (event) => {
    const request = event.data as FrameRequest
    document.documentElement.dataset.frameApi = request.method
    const progress = (phase: string) => {
      try {
        port.postMessage({ id: request.id, progress: phase } satisfies FrameProgress)
      } catch {}
    }
    void dispatch(request, progress).then(
      (result) => {
        document.documentElement.dataset.frameApi = `${request.method}:done`
        const segment = result as SegmentEnvelope
        const transferables: Transferable[] = request.method === 'requestSegment' && !segment.end
          ? [segment.data]
          : request.method === 'pollDownload'
          ? [...(result as DownloadPollResult).videoChunks, ...(result as DownloadPollResult).audioChunks]
          : []
        port.postMessage({ id: request.id, result } satisfies FrameResponse, transferables)
      },
      (error) => {
        document.documentElement.dataset.frameApi = `${request.method}:error`
        logFailure(request.method, error)
        port.postMessage({
          id: request.id,
          error: error instanceof Error ? error.message : String(error),
        } satisfies FrameResponse)
      },
    )
  })
  port.start()
  return () => {
    port.close()
    closeEngineSessions()
  }
}
