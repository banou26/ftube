import type { FrameApi, OpenPlaybackOptions } from './protocol'

import type { YoutubeClient } from '../sources/youtube'

import type { CaptionSource, Cue } from './captions'
import type { PlaybackEntry } from './playback'

import { createYoutubeSource } from '../sources/youtube'
import { createSessionHomeSeenStore } from '../sources/youtube/home-refresh'
import { readAuthUser, readChannel } from '../engine/signed-in'
import { getSettings } from '../settings'
import { combineCues, pairedTrack, parseJson3, signedTextUrl, timedTextUrl, toWebVtt, translationSource } from './captions'
import { cancelAllDownloadSessions, cancelDownloadSession, getDownloadFormats, pollDownloadSession, startDownloadSession } from './download'
import { parseEndScreen } from './end-screen'
import { logFrameFailure } from './failure-log'
import { anonymousCueTracks, askRefusal, catalogInnertube, hasSessionCookie, pendingOwnSession, prefetchInitialPlayerResponse, warmPlaybackResources, youtubeFetch } from './innertube'
import { buildLiveManifest, liveAnchor, timelineEndMs } from './live-manifest'
import { openLiveManifest } from './live-open'
import { cancelPlaybackRequest, cancelTrackMediaRequests, closePlaybackEntry, isCancellation, openPlaybackEntry, requestPlaybackSegment } from './playback'
import { resetIdentity } from './identity'
import { FRAME_METHODS, playbackRefusal } from './protocol'
import { realm } from './realm'

const sessions = new Map<string, PlaybackEntry>()
let sessionId = 0

const LIVE_REFRESH_WAIT_MS = 2_000
const SPECULATIVE_PREWARM_TTL_MS = 4_000

type OpenedPlayback = Awaited<ReturnType<typeof openPlaybackEntry>>

type SpeculativePrewarm = {
  videoId: string
  playerParams?: string
  maxHeight?: number
  stableVolume: boolean
  pinnedHeight?: number
  claimed: boolean
  timer: ReturnType<typeof setTimeout>
  promise: Promise<OpenedPlayback | undefined>
}

let speculativePrewarm: SpeculativePrewarm | undefined
let engineEpoch = 0

const normalizePlaybackOptions = (options?: boolean | OpenPlaybackOptions): OpenPlaybackOptions =>
  typeof options === 'boolean' ? { preview: options } : (options ?? {})

const clearSpeculativePrewarm = (closeEntry = true) => {
  const slot = speculativePrewarm
  if (!slot) return
  speculativePrewarm = undefined
  clearTimeout(slot.timer)
  if (closeEntry && !slot.claimed) {
    void slot.promise.then((opened) => {
      if (opened && !slot.claimed) closePlaybackEntry(opened.entry)
    }).catch(() => {})
  }
}

const speculativeHeightMatches = (
  slot: SpeculativePrewarm,
  maxHeight: number | undefined,
  pinnedHeight: number | undefined,
) => (
  pinnedHeight !== undefined
    ? slot.pinnedHeight === pinnedHeight && slot.maxHeight === maxHeight
    : slot.pinnedHeight === undefined
      && (slot.maxHeight === undefined
        || maxHeight === undefined
        || slot.maxHeight === maxHeight
        || (maxHeight >= 720 && slot.maxHeight === 720))
)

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

const cueFailure = (subject: string, response: Response) => {
  const error = new Error(`youtube: ${subject} answered ${response.status}`)
  if (response.status !== 429) return error
  const after = response.headers.get('Retry-After')
  const wait = after && !Number.isFinite(Number(after)) ? Date.parse(after) - Date.now() : Number(after) * 1_000
  return Object.assign(error, { retryAfterMs: Math.max(1_000, wait || 30_000) })
}

const readCues = async (entry: PlaybackEntry, track: CaptionSource, translateTo?: string) => {
  const subject = translateTo ? 'Auto-translate' : `caption track ${track.id}`
  let primaryFailure: unknown
  try {
    const source = await cueSourceFor(entry, track)
    const response = await youtubeFetch(timedTextUrl(source.url, translateTo))
    if (response.ok) {
      const cues = parseJson3(await response.text())
      if (cues.length) return cues
    } else {
      primaryFailure = cueFailure(subject, response)
      if (response.status === 429 && response.headers.has('Retry-After')) return Promise.reject(primaryFailure)
    }
  } catch (error) {
    primaryFailure = error
  }
  const fallback = await youtubeFetch(signedTextUrl(track.url, await entry.mint(), translateTo))
  if (!fallback.ok) throw cueFailure(subject, fallback)
  const cues = parseJson3(await fallback.text())
  if (cues.length) return cues
  if (primaryFailure instanceof Error) throw primaryFailure
  throw new Error(`youtube: ${subject} was answered with no cues`)
}

// Reuse either half of a pair across menu changes. Keep at most one translation
// per source alongside the original, and never keep a failed read.
const originals = new WeakMap<CaptionSource, Cue[]>()
const translated = new WeakMap<CaptionSource, { language: string, cues: Cue[] }>()
const cachedCues = async (entry: PlaybackEntry, track: CaptionSource, language?: string) => {
  const last = translated.get(track)
  const saved = language ? last?.language === language && last.cues : originals.get(track)
  if (saved) return saved
  const cues = await readCues(entry, track, language)
  if (language) translated.set(track, { language, cues })
  else originals.set(track, cues)
  return cues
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

// The history pause of a signed-in account is handled by YouTube itself.
const historyEnabled = () => hasSessionCookie() || !getSettings().historyPaused

const buildApi = (): FrameApi => {
  const { id: _sourceId, ...sourceApi } = createYoutubeSource({
    fetch: youtubeFetch,
    anonymousFetch: (input, init) => realm.anonymousFetch(input, init),
    createClient: () => catalogInnertube() as unknown as Promise<YoutubeClient>,
    signedIn: hasSessionCookie,
    ownSession: pendingOwnSession,
    homeSeen: createSessionHomeSeenStore(() => `${hasSessionCookie() ? 'in' : 'out'}:${readAuthUser() ?? ''}:${readChannel() ?? ''}`),
    onShortsSeed: (videoId) => {
      void prefetchInitialPlayerResponse(videoId).catch(() => {})
    },
  })
  return {
    ...sourceApi,
    resetIdentity,
    prefetchPlayback: async (videoId, playerParams, options) => {
      if (options?.prewarmSession) {
        const maxHeight = options.prewarmSession.maxHeight
        const stableVolume = Boolean(options.prewarmSession.stableVolume)
        const pinnedHeight = options.prewarmSession.pinnedHeight
        if (
          speculativePrewarm
          && !speculativePrewarm.claimed
          && speculativePrewarm.videoId === videoId
          && speculativePrewarm.playerParams === playerParams
          && speculativePrewarm.maxHeight === maxHeight
          && speculativePrewarm.stableVolume === stableVolume
          && speculativePrewarm.pinnedHeight === pinnedHeight
        ) {
          return
        }
        clearSpeculativePrewarm(true)
        const slot: SpeculativePrewarm = {
          videoId,
          playerParams,
          maxHeight,
          stableVolume,
          pinnedHeight,
          claimed: false,
          timer: undefined as unknown as ReturnType<typeof setTimeout>,
          promise: Promise.resolve(undefined),
        }
        slot.timer = setTimeout(() => {
          if (speculativePrewarm === slot && !slot.claimed) clearSpeculativePrewarm(true)
        }, SPECULATIVE_PREWARM_TTL_MS)
        ;(slot.timer as { unref?: () => void }).unref?.()
        speculativePrewarm = slot
        slot.promise = openPlaybackEntry(videoId, maxHeight, playerParams, stableVolume, {
          prewarm: true,
          ...(pinnedHeight !== undefined ? { pinnedHeight } : {}),
        }).then(
          (opened) => {
            if (speculativePrewarm !== slot) {
              if (!slot.claimed) closePlaybackEntry(opened.entry)
              return slot.claimed ? opened : undefined
            }
            if (opened.source.isLive && !slot.claimed) {
              closePlaybackEntry(opened.entry)
              clearSpeculativePrewarm(false)
              return undefined
            }
            return opened
          },
          (error: unknown) => {
            // The open that claims this press must show the prompt, even if the answer arrived first.
            if (playbackRefusal(error)?.manualRetry) throw error
            if (speculativePrewarm === slot && !slot.claimed) clearSpeculativePrewarm(false)
            return undefined
          },
        )
        void slot.promise.catch(() => {})
        return
      }
      if (
        speculativePrewarm
        && !speculativePrewarm.claimed
        && speculativePrewarm.videoId === videoId
        && speculativePrewarm.playerParams === playerParams
      ) {
        return
      }
      if (options?.fastOnly) {
        void prefetchInitialPlayerResponse(videoId, playerParams, false, { fastOnly: true }).catch(() => {})
        return
      }
      void prefetchInitialPlayerResponse(videoId, playerParams).catch(() => {})
    },
    warmPlayback: async () => {
      warmPlaybackResources()
    },
    openPlayback: async (videoId, maxHeight, playerParams, stableVolume, options) => {
      const id = `playback:${++sessionId}`
      const openEpoch = engineEpoch
      const normalized = normalizePlaybackOptions(options)
      const stable = Boolean(stableVolume)
      let opened: OpenedPlayback | undefined
      const canClaimSpeculative = !normalized.preview
        && !normalized.cover
        && normalized.prewarm !== false
        && !(normalized.startTimeMs && normalized.startTimeMs > 0)
        && speculativePrewarm
        && !speculativePrewarm.claimed
        && speculativePrewarm.videoId === videoId
        && speculativePrewarm.playerParams === playerParams
        && speculativePrewarm.stableVolume === stable
        && speculativeHeightMatches(speculativePrewarm, maxHeight, normalized.pinnedHeight)
      if (canClaimSpeculative && speculativePrewarm) {
        const slot = speculativePrewarm
        slot.claimed = true
        speculativePrewarm = undefined
        clearTimeout(slot.timer)
        const claimed = await slot.promise
        if (claimed && !claimed.entry.closed) {
          if (!claimed.source.isLive || maxHeight === undefined || claimed.entry.maxHeight === maxHeight) {
            opened = claimed
          } else {
            closePlaybackEntry(claimed.entry)
          }
        }
      } else if (!normalized.preview) {
        clearSpeculativePrewarm(true)
      }
      const { source, entry } = opened ?? (options !== undefined
        ? await openPlaybackEntry(videoId, maxHeight, playerParams, stableVolume, options)
        : await openPlaybackEntry(videoId, maxHeight, playerParams, stableVolume))
      if (!normalized.unwatched && !normalized.short && historyEnabled()) source.registerPlayback?.()
      let manifest: string
      try {
        if (engineEpoch !== openEpoch) throw new Error('youtube: engine sessions closed')
        manifest = source.isLive
          ? await openLiveManifest(entry.player, { sessionId: id, videoId, manifestFor: () => liveManifestFor(entry) })
          : entry.player.manifest
        if (engineEpoch !== openEpoch) throw new Error('youtube: engine sessions closed')
      } catch (error) {
        closePlaybackEntry(entry)
        throw error
      }
      const player = entry.player
      // The player opens the next slide in advance. Dropping that session must also drop the unsent start.
      if (normalized.short && !normalized.unwatched) entry.startShort = source.registerPlayback
      sessions.set(id, entry)
      return {
        id,
        durationMs: player.durationMs,
        lengthSeconds: source.lengthSeconds,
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
    shortStarted: async (id) => {
      const entry = sessions.get(id)
      if (!entry?.startShort) return
      const register = entry.startShort
      entry.startShort = undefined
      if (historyEnabled()) register('shortspage')
    },
    askRefusal,
    // the page an intent prefetch read for the click, which a card's playback neither uses nor drops
    endScreen: async (videoId) => parseEndScreen(await prefetchInitialPlayerResponse(videoId)),
    requestSegment: async (request, progress: (phase: string) => void = () => {}) => {
      const entry = sessions.get(request.sessionId)
      if (!entry) throw new Error(`youtube: unknown playback session ${request.sessionId}`)
      return requestPlaybackSegment(entry, request, progress)
    },
    liveManifest: async (id, playerMs) => {
      const entry = sessions.get(id)
      if (!entry) throw new Error(`youtube: unknown playback session ${id}`)
      entry.player.startLivePump(playerMs)
      const deadline = Date.now() + LIVE_REFRESH_WAIT_MS
      for (;;) {
        const manifest = liveManifestFor(entry)
        const late = Date.now() > deadline
        // a player that went on to live asks for nothing there until the manifest lists it
        const short = playerMs > entry.player.liveEndMs
        if (manifest && (late || !short)) {
          entry.lastLiveManifest = manifest
          return manifest
        }
        if (late) break
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      if (entry.lastLiveManifest) return entry.lastLiveManifest
      throw new Error(`youtube: live session ${id} has no delivered segments`)
    },
    captionCues: async (id, trackId, translateTo, withOriginal) => {
      const entry = sessions.get(id)
      if (!entry) throw new Error(`youtube: unknown playback session ${id}`)
      const track = entry.captions.find((candidate) => candidate.id === trackId)
      if (!track) throw new Error(`youtube: unknown caption track ${trackId}`)
      if (!translateTo) return toWebVtt(await cachedCues(entry, track))
      const native = withOriginal && pairedTrack(entry.captions, track, translateTo)
      const translate = (failure?: unknown) => {
        const source = withOriginal ? translationSource(entry.captions, track) : track
        if (!source?.translatable || !entry.translations.some(item => item.languageCode === translateTo)) {
          throw failure ?? new Error(`youtube: no Auto-translate into ${translateTo}`)
        }
        if (failure instanceof Error && 'retryAfterMs' in failure) throw failure
        return cachedCues(entry, source, translateTo)
      }
      const other = native ? cachedCues(entry, native).catch(translate) : translate()
      if (!withOriginal) return toWebVtt(await other)
      const [original, second] = await Promise.all([cachedCues(entry, track), other])
      return toWebVtt(combineCues(original, second))
    },
    cancelSegment: async (id, requestId, withStream) => {
      const entry = sessions.get(id)
      if (!entry) return
      cancelPlaybackRequest(entry, requestId)
      if (withStream) entry.player.cancelHarvest()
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

/** Cancels active playback and download sessions when resetting the in-process engine. */
export const closeEngineSessions = () => {
  engineEpoch += 1
  clearSpeculativePrewarm(true)
  for (const entry of sessions.values()) closePlaybackEntry(entry)
  sessions.clear()
  cancelAllDownloadSessions()
}

/**
 * Serves the FrameApi directly in-process with zero MessagePort serialization or buffer transfers, recording the
 * `data-frame-api` diagnostics and structured error logs.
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
          if (!isCancellation(error)) logFrameFailure(method, error)
          throw error
        },
      )
    }]),
  ) as FrameApi
}
