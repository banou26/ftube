import type { DownloadPollResult, FrameApi, FrameMethod, PlaybackSession, SegmentRequest, StartDownloadResult } from '../frame/protocol'

import { FRAME_METHODS } from '../frame/protocol'
import { onlyReloadHelps } from '../warm-code'
import { startAgentHost } from './agent-host'
import { lineIsToBlame, noteFkn } from './line'
import { abortPlatformEgress, openPlatform, startPlatform } from './platform'
import { noteEngine, readSignedIn } from './signed-in'
import { lineIsBusy, startedSlowly } from './slow-start'
import { stepEnabled } from './step-flag'

type EngineConnection = {
  api: FrameApi
  close(error: Error): void
  downloading(): boolean
}

let engine: Promise<FrameApi> | undefined
let engineConnection: EngineConnection | undefined
let engineCleanup: (() => void) | undefined
let engineReject: ((error: Error) => void) | undefined
let engineGeneration = 0

const RETRY_DELAYS_MS = [1_000, 2_000, 4_000]
// Background questions should fail softly instead of tearing down playback or the entire engine generation.
const NON_FATAL_TIMEOUT_METHODS = new Set<FrameMethod>(['unseenNotificationCount', 'askRefusal', 'videoTitles'])

const isTransientLoadError = (message: string) =>
  /failed to fetch|dynamically imported module|importing a module script failed|networkerror|load failed/i.test(message)

type PendingCall = {
  method: FrameMethod
  optional: boolean
  segment?: SegmentRequest
  startedAt: number
  timeout?: ReturnType<typeof setTimeout>
  reject(reason?: unknown): void
}

/**
 * Wraps the engine `FrameApi` with inactivity timeouts and soft-failure isolation for background questions. What a video needs
 * fails as soon as `canStart` does.
 */
export const wrapDirectFrameApi = (rawApi: FrameApi, onFatal: (error: Error) => void, canStart = async () => {}): EngineConnection => {
  let requestId = 0
  let closed = false
  const pending = new Map<number, PendingCall>()
  // A transfer still needs this engine between polls, for example while the last bytes are written to disk.
  const downloads = new Set<string>()
  const downloading = () => downloads.size > 0 || [...pending.values()].some(({ method }) =>
    method === 'downloadFormats' || method === 'startDownload' || method === 'pollDownload')
  const close = (error: Error) => {
    if (closed) return
    closed = true
    for (const request of pending.values()) {
      clearTimeout(request.timeout)
      request.reject(error)
    }
    pending.clear()
    downloads.clear()
  }
  const fail = (error: Error) => {
    close(error)
    onFatal(error)
  }
  const armTimeout = (id: number, request: PendingCall, graceUsed = false) => {
    clearTimeout(request.timeout)
    // over 400 kbit/s a first video opens after 60 s and more
    const timeoutMs = request.method === 'requestSegment' ? 20_000 : startedSlowly() ? 180_000 : 90_000
    const armedAt = Date.now()
    const timer = setTimeout(async () => {
      if (!pending.has(id)) return
      if (request.optional) {
        pending.delete(id)
        document.documentElement.dataset.frameResponse = 'error'
        request.reject(new Error(`${request.method} timed out after ${timeoutMs / 1_000}s of inactivity`))
        return
      }
      const timerOvershot = Date.now() - armedAt > timeoutMs + 15_000
      const hiddenNonSegment = request.method !== 'requestSegment' && typeof document !== 'undefined' && document.hidden
      if (!graceUsed && (timerOvershot || hiddenNonSegment)) {
        armTimeout(id, request, true)
        return
      }
      const lineGone = await lineIsToBlame()
      if (!pending.has(id) || request.timeout !== timer) return
      if (lineGone) {
        // no fault of the engine then: a piece goes back to the player, which asks anew, and anything else waits on
        if (request.method !== 'requestSegment') {
          armTimeout(id, request)
          return
        }
        pending.delete(id)
        request.reject(new Error('youtube: nothing came over the line'))
        return
      }
      const error = new Error(`yt-client: ${request.method} timed out after ${timeoutMs / 1_000}s of inactivity`)
      document.documentElement.dataset.playbackRecovery = error.message
      // Restart just this player. Resetting the whole engine would cancel every save.
      if ((request.segment || request.method === 'openPlayback') && downloading()) {
        pending.delete(id)
        request.reject(error)
        if (request.segment) {
          const { sessionId, requestId } = request.segment
          void rawApi.cancelSegment(sessionId, requestId, true).catch(() => {})
        }
        return
      }
      fail(error)
    }, timeoutMs)
    request.timeout = timer
  }

  const call = (method: FrameMethod, args: unknown[]) => new Promise<unknown>((resolve, reject) => {
    if (closed) {
      reject(new Error('yt-client: frame API is closed'))
      return
    }
    const id = ++requestId
    const startedAt = performance.now()
    document.documentElement.dataset.frameRequest = method
    document.documentElement.dataset.frameRequestId = String(id)
    document.documentElement.dataset.frameRequestStartedAt = String(Math.round(startedAt))
    const segment = method === 'requestSegment' ? args[0] as SegmentRequest : undefined
    // An interface can have fallen back to Explore or returned to the player long before this timeout.
    const optional = NON_FATAL_TIMEOUT_METHODS.has(method) || (method === 'home' && args[2] === 'interface')
    const request: PendingCall = { method, optional, segment, startedAt, reject }
    pending.set(id, request)
    armTimeout(id, request)
    const onProgress = (phase: string) => {
      if (closed || !pending.has(id)) return
      document.documentElement.dataset.frameProgress = phase
      if (phase === 'headers') noteFkn()
      if (phase === 'body') noteFkn(segment?.sessionId)
      armTimeout(id, request)
    }
    const run = segment
      ? rawApi.requestSegment(segment, onProgress)
      : (rawApi[method] as (...params: unknown[]) => Promise<unknown>)(...args)
    // YouTube can well answer where not one piece of the video would come, so its answer alone tells nothing
    const needsLine = method === 'openPlayback' || method === 'requestSegment'
    ;(needsLine ? Promise.race([run, canStart().then(() => run)]) : run).then(
      (result) => {
        if (closed) return
        if (!pending.delete(id)) {
          if (method === 'openPlayback') void rawApi.closePlayback((result as PlaybackSession).id).catch(() => {})
          return
        }
        clearTimeout(request.timeout)
        if (method === 'startDownload') downloads.add((result as StartDownloadResult).downloadId)
        if (method === 'cancelDownload' || (method === 'pollDownload' && (result as DownloadPollResult).done)) {
          downloads.delete(args[0] as string)
        }
        document.documentElement.dataset.frameResponse = 'done'
        document.documentElement.dataset.frameResponseMs = String(Math.round(performance.now() - startedAt))
        resolve(result)
      },
      (error: unknown) => {
        if (closed || !pending.delete(id)) return
        clearTimeout(request.timeout)
        if (method === 'pollDownload' || method === 'cancelDownload') downloads.delete(args[0] as string)
        document.documentElement.dataset.frameResponse = 'error'
        document.documentElement.dataset.frameResponseMs = String(Math.round(performance.now() - startedAt))
        reject(error instanceof Error ? error : new Error(String(error)))
        // it can still open, and then has no player
        if (method === 'openPlayback') void run.then((late) => rawApi.closePlayback((late as PlaybackSession).id)).catch(() => {})
      },
    )
  })

  return {
    api: Object.fromEntries(
      FRAME_METHODS.map((method) => [method, (...args: unknown[]) => call(method, args)]),
    ) as FrameApi,
    close,
    downloading,
  }
}

const invalidateEngine = (generation: number, error: Error) => {
  if (generation !== engineGeneration) return
  engineGeneration += 1
  abortPlatformEgress()
  engineCleanup?.()
  engineCleanup = undefined
  const connection = engineConnection
  engineConnection = undefined
  connection?.close(error)
  engineReject?.(error)
  engineReject = undefined
  engine = undefined
}

/**
 * Starts the in-process engine once per generation (`__yt_engine__/local.ts`), retrying transient chunk load drops on
 * `online` or an exponential backoff timer so initial playback never gets stranded by a brief network hiccup.
 */
export const startEngine = (options?: { deferAgent?: boolean, warmAgent?: boolean }) => {
  if (engine) {
    if (options?.warmAgent || options?.deferAgent === false) startAgentHost({ lazy: lineIsBusy() })
    return engine
  }
  const deferAgent = lineIsBusy() || (Boolean(options?.deferAgent) && !options?.warmAgent)
  const generation = ++engineGeneration
  engine = new Promise<FrameApi>((resolve, reject) => {
    engineReject = reject
    // signed out, YouTube answers the browser itself, so its lists do not wait for FKN's page
    const platformReady = readSignedIn() ? startPlatform() : openPlatform()
    platformReady.catch(() => {})
    const agentHost = startAgentHost({ lazy: deferAgent })
    const direct = stepEnabled('direct')

    let retryCount = 0
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    let onOnlineListener: ((event?: Event) => void) | undefined

    const clearRetry = () => {
      clearTimeout(retryTimer)
      retryTimer = undefined
      if (onOnlineListener) {
        window.removeEventListener('online', onOnlineListener)
        onOnlineListener = undefined
      }
    }

    const scheduleRetry = () => {
      if (generation !== engineGeneration || retryTimer !== undefined) return
      const delay = RETRY_DELAYS_MS[Math.min(retryCount, RETRY_DELAYS_MS.length - 1)]!
      retryCount += 1
      const go = (event?: Event) => {
        if (event && ('data' in event || (event.type && event.type !== 'online'))) return
        clearRetry()
        if (generation !== engineGeneration) return
        void attempt()
      }
      onOnlineListener = go
      window.addEventListener('online', go)
      retryTimer = setTimeout(() => go(), delay)
    }

    engineCleanup = clearRetry

    const attempt = async () => {
      try {
        const { startLocalEngine } = await import('../../__yt_engine__/local')
        if (generation !== engineGeneration) return
        const platform = await platformReady
        if (generation !== engineGeneration) return
        const handle = await startLocalEngine({
          platform,
          agentHost,
          direct,
          isCurrent: () => generation === engineGeneration,
        })
        if (generation !== engineGeneration) {
          handle.close()
          return
        }
        clearRetry()
        engineReject = undefined
        document.documentElement.dataset.ytSignedIn = String(handle.signedIn)
        noteEngine(handle.signedIn)
        engineConnection = wrapDirectFrameApi(handle.api, (error) => invalidateEngine(generation, error), platform.canStart)
        engineCleanup = () => {
          clearRetry()
          handle.close()
        }
        resolve(engineConnection.api)
      } catch (error) {
        if (generation !== engineGeneration) return
        const message = error instanceof Error ? error.message : String(error)
        if (isTransientLoadError(message)) {
          if (retryCount > 0) void onlyReloadHelps()
          scheduleRetry()
          return
        }
        invalidateEngine(generation, error instanceof Error ? error : new Error(message))
      }
    }

    void attempt()
  })
  return engine
}

/** The anonymous transport is installed before this becomes true and is invalidated with the engine. */
export const hasActiveEngine = () => engineConnection !== undefined

/** A grant must keep using the same engine, without replaying a request on a replacement. */
export const activeHomeReader = (): Pick<FrameApi, 'home' | 'videoTitles'> | undefined => engineConnection?.api

/** Why YouTube does not play a video, or undefined when it does, asked the way the video itself comes. */
export const askRefusal = async (videoId: string) => (await startEngine()).askRefusal(videoId)

export const resetEngine = (reason?: 'playback') => {
  // An account change always closes the old engine. A player can reopen its own session beside a running save.
  if (reason === 'playback' && engineConnection?.downloading()) return
  invalidateEngine(engineGeneration, new Error('yt-client: engine reset'))
}
