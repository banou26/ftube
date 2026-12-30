import type { SabrFormat } from 'googlevideo/shared-types'

import { MediaSource } from '@banou/ponyfill'
import { buildURL } from 'bgutils-js'
import { buildSabrFormat, FormatKeyUtils } from 'googlevideo/utils'
import { Constants, Innertube, Platform, Player, Types, UniversalCache, Utils, YT } from 'youtubei.js/web'

import type { PlaybackFormat, PlaybackRefusal } from './protocol'

import { INTERFACE_ACCEPT_LANGUAGE, INTERFACE_LANGUAGE } from '../engine/accept-language'
import { clearLastPlayer, fastPlayerRequestBody, lastPlayerClearRevision, PLAYER_ENDPOINT, readLastPlayer, writeLastPlayer } from '../engine/last-player'
import { loadedLib, startPlatform, takeEarlyPlayerPrefetch } from '../engine/platform'
import { freshHeaders } from '../engine/relay-nonce'
import { readAuthSource, readAuthUser, readAuthUserIndex, readChannel } from '../engine/signed-in'
import { lineIsBusy } from '../engine/slow-start'
import { keepOnSuccess } from '../keep-on-success'
import { getSettings } from '../settings'
import { WEB_APP_SWITCHES, WEB_CLIENT_VERSION } from '../sources/youtube/client-version'
import { engineAgent } from './agent'
import { askThroughFrame } from './ask-frame'
import { awaitWarmPoTokenSession, clearStoredToken, hasLivePoTokenSession, mintPoToken, recoverPoTokenSession, warmPoTokenSession } from './botguard'
import type { CaptionSource, TranslationLanguage } from './captions'
import type { EndScreenElement } from './end-screen'
import type { Storyboard } from './storyboard'

import { parseCaptionTracks, parseTranslationLanguages } from './captions'
import { egressFetch, leaveServer } from './egress'
import { parseEndScreen } from './end-screen'
import { evenAudioBitrates, manifestFormats, pickAudioFormat, pickInitialVideoFormat, playableFormats, shownFormats } from './formats'
import { DIRECT_PATIENCE_MS, directPauses, simpleRequest } from './lanes'
import { buildVodManifest } from './live-manifest'
import { COLD_START_MAX_MS, isComing, isLoginPrompt, isWatchPageNotFound, NOT_IN_FTUBE, playbackRefusal, refusedWith } from './protocol'
import { readRefusal, refusesPlace } from './refusal'
import { parseStoryboards } from './storyboard'
import { catalogContextKey, GVS_ORIGIN_KEY, VISITOR_DATA_KEY } from './identity'
import { knownPlayer, loadKnownPlayer } from './known-player'
import { answerFromDevice, realm } from './realm'
import { searchPlayer } from './search-player'
import { fetchPlayerResponse, pageJsUrlOf, pagePlayerOf, pageStsOf, warmChallengePage } from './watch-page'

export { GVS_ORIGIN_KEY }

type YoutubeFormat = {
  itag: number
  target_duration_sec?: number
  approx_duration_ms?: number | string
  width?: number
  height?: number
  bitrate: number
  average_bitrate?: number
  mime_type: string
  quality_label?: string
  fps?: number
  color_info?: { primaries?: string, transfer_characteristics?: string, matrix_coefficients?: string }
  xtags?: string
  is_drc?: boolean
  is_vb?: boolean
  is_dubbed?: boolean
  is_auto_dubbed?: boolean
  is_descriptive?: boolean
  is_secondary?: boolean
  is_original?: boolean
  has_audio: boolean
  has_video: boolean
  language?: string | null
  audio_channels?: number
  audio_track?: { id: string, display_name?: string, audio_is_default?: boolean }
  init_range?: { start: number, end: number }
  index_range?: { start: number, end: number }
  projection_type?: string
}

type InnertubeContext = {
  client: {
    visitorData: string
    clientVersion: string
    clientName: string
    hl?: string
    gl?: string
    remoteHost?: string
    configInfo?: Record<string, unknown>
    rolloutToken?: string
    deviceExperimentId?: string
    osName: string
    osVersion: string
    userAgent: string
  }
}

export const CATALOG_CONTEXT_REFRESH_MS = 60 * 60 * 1000

export type CatalogIdentity = {
  hl: string
  signedIn: boolean
  authUser?: string
  channel?: string
}

export type CachedCatalogContext = CatalogIdentity & {
  v: 1
  visitorData: string
  clientVersion: string
  gl?: string
  remoteHost?: string
  configInfo?: Record<string, unknown>
  rolloutToken?: string
  deviceExperimentId?: string
  userAgent?: string
  apiKey?: string
  configData?: string
  savedAt: number
}

;(Constants as unknown as { CLIENTS: { WEB: { VERSION: string } } }).CLIENTS.WEB.VERSION = WEB_CLIENT_VERSION

const isSandboxOrigin = () => {
  try {
    const host = location.hostname
    return host === 'sdbx.app' || host.endsWith('.sdbx.app') || host.endsWith('.sdbx.localhost')
  } catch {
    return false
  }
}

let evalBlocked = false

const isEvalCspError = (error: unknown) =>
  error instanceof EvalError
  || /content security policy|unsafe-eval|blocked by csp/i.test(error instanceof Error ? error.message : String(error))

const NSIG_PROC_MARKER = '\nfunction process(n = "", sp = "", s = "") {'
const NSIG_CALL_MARKER = '\n\nreturn process('
const MAX_COMPILED_PROCESSORS = 4
type CompiledProcess = (n?: string, sp?: string, s?: string) => unknown
const compiledProcessors = new Map<string, CompiledProcess>()

const compileProcessor = (output: string): CompiledProcess | undefined => {
  const procIndex = output.indexOf(NSIG_PROC_MARKER)
  if (procIndex < 0) return undefined
  const callIndex = output.lastIndexOf(NSIG_CALL_MARKER)
  if (callIndex <= procIndex) return undefined
  const key = output.slice(0, callIndex)
  let fn = compiledProcessors.get(key)
  if (!fn) {
    // oxlint-disable-next-line typescript/no-implied-eval
    fn = new Function(`${key}\nreturn process;`)() as CompiledProcess
    if (compiledProcessors.size >= MAX_COMPILED_PROCESSORS) {
      compiledProcessors.delete(compiledProcessors.keys().next().value!)
    }
    compiledProcessors.set(key, fn)
  }
  return fn
}

const runCompiledProcessor = (output: string, env: Record<string, Types.VMPrimative>) => {
  const fn = compileProcessor(output)
  if (!fn) return undefined
  const n = typeof env.n === 'string' ? env.n : ''
  const sp = typeof env.sp === 'string' ? env.sp : ''
  const sig = typeof env.sig === 'string' ? env.sig : ''
  return { result: fn(n, sp, sig) }
}

const precompilePlayerProcessor = (player: Player) => {
  const output = (player as { data?: { output?: unknown } }).data?.output
  if (typeof output !== 'string' || !output || evalBlocked || isSandboxOrigin()) return
  try {
    const proc = Utils.getNsigProcessorFn?.()
    if (!proc) return
    compileProcessor(`${output}\n${proc}`)
  } catch (error) {
    if (isEvalCspError(error)) evalBlocked = true
  }
}

/* Evaluates only what youtubei.js already built: Player.decipher appends its own processor ending in
   `return process(n, sp, s)`. Cache the compiled base script + process function per playerId so repeat n/sig deciphers
   invoke `process(n, sp, s)` directly instead of re-parsing 180 KB of extracted JS per format.
   Inside FKN sandbox realms whose CSP omits `unsafe-eval`, delegate to the attached YouTube page agent instead. */
Platform.shim.eval = async (data: Types.BuildScriptResult, env: Record<string, Types.VMPrimative>) => {
  if (evalBlocked || isSandboxOrigin()) {
    const agent = engineAgent()
    if (agent) return agent.decipher(data.output)
  }
  try {
    if (env && ('n' in env || 'sp' in env || 'sig' in env)) {
      const compiled = runCompiledProcessor(data.output, env)
      if (compiled) return compiled.result
    }
    // oxlint-disable-next-line typescript/no-implied-eval
    return new Function(data.output)()
  } catch (error) {
    if (!isEvalCspError(error)) throw error
    evalBlocked = true
    const agent = engineAgent()
    if (!agent) throw error
    return agent.decipher(data.output)
  }
}

const readVisitorData = () => {
  try {
    return localStorage.getItem(VISITOR_DATA_KEY) ?? undefined
  } catch {
    return undefined
  }
}

const storeVisitorData = (visitorData: string) => {
  try {
    localStorage.setItem(VISITOR_DATA_KEY, visitorData)
  } catch {}
}

// A page that waits for Back hears nothing of a sign-in, a sign-out or a deletion in another tab, and Safari 27 then shows it
// as it was left. Each of them brings another visitor
if (typeof window !== 'undefined') {
  let left: string | undefined
  window.addEventListener?.('pagehide', () => { left = readVisitorData() })
  window.addEventListener?.('pageshow', ({ persisted }) => { if (persisted && readVisitorData() !== left) location.reload() })
}

/** Whether this engine reads YouTube signed in: the FKN page answered a session at boot, and no answer ended it since. */
export const hasSessionCookie = () => realm.cookie !== undefined && !realm.signedOut

const currentAuthCookie = () => (realm.signedOut ? undefined : realm.cookie)

/** The engine's fetch for youtubei.js, captions and the watch page: each request takes its lane (lanes.ts). */
export const youtubeFetch = (input: RequestInfo | URL, init?: RequestInit) => realm.fetch(input, init)

let resolvedCatalog: Innertube | undefined

const sanitizeClientVersion = (rawVersion: string | undefined) => {
  if (!rawVersion) return WEB_CLIENT_VERSION
  if (/^\d+\.\d{8}\.\d{2}\.\d{2}$/.test(rawVersion)) return rawVersion
  return rawVersion.match(/(\d+\.\d{8}\.\d{2}\.\d{2})$/)?.[1] ?? WEB_CLIENT_VERSION
}

const sameCatalogIdentity = (a: CatalogIdentity, b: CatalogIdentity) =>
  a.hl === b.hl
  && a.signedIn === b.signedIn
  && (a.authUser ?? undefined) === (b.authUser ?? undefined)
  && (a.channel ?? undefined) === (b.channel ?? undefined)

const currentCatalogIdentity = (): CatalogIdentity => {
  const signedIn = hasSessionCookie()
  return {
    hl: INTERFACE_LANGUAGE,
    signedIn,
    authUser: signedIn ? readAuthUser() : undefined,
    channel: signedIn ? readChannel() : undefined,
  }
}

/** The YouTube session context that was kept for this language and account, however old. */
export const readCachedCatalogContext = (
  identity: CatalogIdentity,
  now = Date.now(),
): CachedCatalogContext | undefined => {
  try {
    const raw = localStorage.getItem(catalogContextKey(identity.signedIn))
    if (!raw) return undefined
    const parsed = JSON.parse(raw) as Partial<CachedCatalogContext> | null
    if (!parsed || parsed.v !== 1 || typeof parsed.savedAt !== 'number') return undefined
    if (parsed.savedAt > now) return undefined
    if (typeof parsed.visitorData !== 'string' || !parsed.visitorData) return undefined
    if (typeof parsed.clientVersion !== 'string' || !parsed.clientVersion) return undefined
    if (!parsed.hl || typeof parsed.signedIn !== 'boolean' || !sameCatalogIdentity(parsed as CatalogIdentity, identity)) return undefined
    return parsed as CachedCatalogContext
  } catch {
    return undefined
  }
}

/** Persists a resolved YouTube session context so returning loads skip `/sw.js_data` and `/config`. */
export const writeCachedCatalogContext = (entry: CachedCatalogContext) => {
  try {
    localStorage.setItem(catalogContextKey(entry.signedIn), JSON.stringify(entry))
  } catch {}
}

/** Hydrates an `Innertube` client's session context from a cached snapshot. */
export const applyCachedCatalogContext = (client: Innertube, cached: CachedCatalogContext) => {
  const session = client.session as unknown as { context: InnertubeContext, api_key?: string, config_data?: string }
  const clientCtx = session.context.client
  clientCtx.hl = cached.hl
  clientCtx.visitorData = cached.visitorData
  // retrieve_innertube_config can hand back a canary/experiment clientVersion; sanitize before applying.
  clientCtx.clientVersion = sanitizeClientVersion(cached.clientVersion)
  if (cached.signedIn) {
    if (cached.gl) clientCtx.gl = cached.gl
    if (cached.remoteHost !== undefined) clientCtx.remoteHost = cached.remoteHost
  } else {
    // that session came through FKN's relay and names its country; with none, YouTube takes that of whoever asks
    delete clientCtx.gl
  }
  if (cached.configInfo) clientCtx.configInfo = cached.configInfo
  if (cached.rolloutToken !== undefined) clientCtx.rolloutToken = cached.rolloutToken
  if (cached.deviceExperimentId !== undefined) clientCtx.deviceExperimentId = cached.deviceExperimentId
  if (cached.apiKey) session.api_key = cached.apiKey
  if (cached.configData !== undefined) session.config_data = cached.configData
}

const persistCatalogClient = (client: Innertube, identity: CatalogIdentity, now = Date.now()) => {
  const session = client.session as unknown as { context: InnertubeContext, api_key?: string, config_data?: string }
  const clientCtx = session.context.client
  clientCtx.hl = identity.hl
  clientCtx.clientVersion = sanitizeClientVersion(clientCtx.clientVersion)
  storeVisitorData(clientCtx.visitorData)
  const snapshot: CachedCatalogContext = {
    v: 1,
    ...identity,
    visitorData: clientCtx.visitorData,
    clientVersion: clientCtx.clientVersion,
    ...(clientCtx.gl ? { gl: clientCtx.gl } : {}),
    ...(clientCtx.remoteHost !== undefined ? { remoteHost: clientCtx.remoteHost } : {}),
    ...(clientCtx.configInfo ? { configInfo: clientCtx.configInfo } : {}),
    ...(clientCtx.rolloutToken !== undefined ? { rolloutToken: clientCtx.rolloutToken } : {}),
    ...(clientCtx.deviceExperimentId !== undefined ? { deviceExperimentId: clientCtx.deviceExperimentId } : {}),
    ...(clientCtx.userAgent ? { userAgent: clientCtx.userAgent } : {}),
    ...(session.api_key ? { apiKey: session.api_key } : {}),
    ...(session.config_data !== undefined ? { configData: session.config_data } : {}),
    savedAt: now,
  }
  writeCachedCatalogContext(snapshot)
  return snapshot
}

/** Fetches YouTube's own session for the visitor `initialVisitor`, or for a new one, keeps it, and has `targetClient` ask with it. */
const refreshCatalog = async (
  expected: CatalogIdentity,
  targetClient: Innertube,
  authCookie: string | undefined,
  initialVisitor: string | undefined,
) => {
  const fresh = await Innertube.create({
    fetch: youtubeFetch,
    lang: INTERFACE_LANGUAGE,
    generate_session_locally: false,
    retrieve_innertube_config: true,
    retrieve_player: false,
    // or youtubei.js makes up what YouTube refused, and that would be kept
    fail_fast: true,
    visitor_data: initialVisitor,
    ...(authCookie && { cookie: authCookie, account_index: readAuthUserIndex() }),
  })
  if (resolvedCatalog !== targetClient) return
  // Abort refresh writeback if resetIdentity() ran or visitorData changed while the request was in flight.
  if (readVisitorData() !== initialVisitor) return
  const currentIdentity = currentCatalogIdentity()
  if (!sameCatalogIdentity(currentIdentity, expected)) return
  if (initialVisitor) {
    (fresh.session.context as unknown as InnertubeContext).client.visitorData = initialVisitor
  }
  const snapshot = persistCatalogClient(fresh, currentIdentity)
  applyCachedCatalogContext(targetClient, snapshot)
}

const scheduleCatalogRefresh = (
  expected: CatalogIdentity,
  targetClient: Innertube,
  authCookie: string | undefined,
) => {
  const initialVisitor = readVisitorData()
  const run = () => {
    if (readVisitorData() !== initialVisitor) return
    void refreshCatalog(expected, targetClient, authCookie, initialVisitor).catch(() => {})
  }
  if (typeof requestIdleCallback === 'function') {
    requestIdleCallback(run, { timeout: 5_000 })
  } else {
    setTimeout(run, 1_500)
  }
}

let ownSession: Promise<void> | undefined

/** While a first visit asks with a session made up here: settles once it has the one, and with it the visitor id, that YouTube gave it. */
export const pendingOwnSession = () => ownSession

export const catalogInnertube = keepOnSuccess(() => {
  const authCookie = currentAuthCookie()
  const identity = currentCatalogIdentity()
  // resetIdentity clears VISITOR_DATA_KEY; require an existing matching visitor id before reusing the cached context.
  const visitorData = readVisitorData()
  const kept = visitorData ? readCachedCatalogContext(identity) : undefined
  const cached = kept?.visitorData === visitorData ? kept : undefined
  const account = authCookie && { cookie: authCookie, account_index: readAuthUserIndex() }
  if (authCookie && !cached) {
    return Innertube.create({
      fetch: youtubeFetch,
      lang: INTERFACE_LANGUAGE,
      generate_session_locally: false,
      retrieve_innertube_config: true,
      retrieve_player: false,
      visitor_data: visitorData,
      ...account,
    }).then((client) => {
      persistCatalogClient(client, identity)
      resolvedCatalog = client
      return client
    })
  }
  return Innertube.create({
    fetch: youtubeFetch,
    lang: INTERFACE_LANGUAGE,
    generate_session_locally: true,
    retrieve_innertube_config: false,
    retrieve_player: false,
    visitor_data: visitorData,
    ...(cached?.userAgent && { user_agent: cached.userAgent }),
    ...account,
  }).then((client) => {
    resolvedCatalog = client
    if (cached) {
      applyCachedCatalogContext(client, cached)
      if (Date.now() - cached.savedAt >= CATALOG_CONTEXT_REFRESH_MS) {
        scheduleCatalogRefresh(identity, client, authCookie)
      }
    } else {
      // Two round trips sooner than with YouTube's own session, which follows. YouTube gives this one the same answers, and
      // the pages after them to either, as long as it has the web page's switches and names no country (measured 2026-12-25).
      const { client: context } = client.session.context as unknown as InnertubeContext
      context.configInfo = { appInstallData: WEB_APP_SWITCHES }
      delete context.gl
      const own: Promise<void> = refreshCatalog(identity, client, undefined, visitorData).catch(() => {}).then(() => {
        if (ownSession === own) ownSession = undefined
      })
      ownSession = own
    }
    return client
  })
})

const anonymousInnertube = keepOnSuccess(() => Innertube.create({
  fetch: (input, init) => realm.anonymousFetch(input, init),
  lang: INTERFACE_LANGUAGE,
  generate_session_locally: true,
  retrieve_innertube_config: false,
  retrieve_player: false,
  visitor_data: readVisitorData(),
}))

/** Fetches unauthenticated `ANDROID_VR` caption tracks without attaching signed-in Web cookies or SAPISIDHASH. */
export const anonymousCueTracks = async (videoId: string): Promise<CaptionSource[]> => {
  const client = await anonymousInnertube()
  const info = await client.getBasicInfo(videoId, { client: 'ANDROID_VR' })
  return parseCaptionTracks(info.captions)
}

type PlayerCache = NonNullable<Parameters<typeof Player.create>[0]>

const createAsyncPlayerCache = (): PlayerCache & { clear: () => void } => {
  const persistent = new UniversalCache(true)
  const memory = new Map<string, ArrayBuffer>()
  const remember = (key: string, value: ArrayBuffer) => {
    memory.delete(key)
    memory.set(key, value)
    if (memory.size > 6) {
      const oldest = memory.keys().next().value
      if (oldest !== undefined) memory.delete(oldest)
    }
  }
  return {
    get cache_dir() {
      return persistent.cache_dir
    },
    clear: () => {
      memory.clear()
    },
    get: async (key: string) => {
      const hit = memory.get(key)
      if (hit) {
        remember(key, hit)
        return hit
      }
      const persisted = await persistent.get(key).catch(() => undefined)
      if (persisted) remember(key, persisted)
      return persisted
    },
    set: async (key: string, value: ArrayBuffer) => {
      remember(key, value)
      void persistent.set(key, value).catch(() => {})
    },
    remove: async (key: string) => {
      memory.delete(key)
      await persistent.remove(key).catch(() => {})
    },
  }
}

const playerCache = createAsyncPlayerCache()

// Fallback only: used when a watch page names no PLAYER_JS_URL or its page player fails to build.
// Building this eagerly on boot downloads /iframe_api + a 2.5 MB base.js that matched the watch page's player 0 of 78 times (2026-11-05).
const innertube = keepOnSuccess(() => catalogInnertube().then((client) => {
  const context = client.session.context as unknown as InnertubeContext
  const authCookie = currentAuthCookie()
  return Innertube.create({
    fetch: youtubeFetch,
    lang: INTERFACE_LANGUAGE,
    generate_session_locally: true,
    retrieve_innertube_config: false,
    retrieve_player: true,
    cache: playerCache,
    visitor_data: context.client.visitorData,
    user_agent: context.client.userAgent,
    ...(authCookie && { cookie: authCookie, account_index: readAuthUserIndex() }),
  })
}))

const prewarmEgress = (origin: string) => {
  void Promise.resolve(egressFetch(`${origin}/generate_204`, { method: 'GET' }))
    .then((response) => response?.body?.cancel())
    .catch(() => {})
}

const tunneled = new WeakSet<object>()

/** Opens the connection that an answer's media comes over, once per answer, while its player is still being built. */
const openMediaTunnel = (answer: object) => {
  const streamingUrl = (answer as { streamingData?: { serverAbrStreamingUrl?: string } }).streamingData?.serverAbrStreamingUrl
  if (!streamingUrl || tunneled.has(answer)) return
  tunneled.add(answer)
  prewarmEgress(new URL(streamingUrl).origin)
}

export const initInnertube = () => {
  // this browser has its file already, so it is ready before a video asks for it
  const stored = readLastPlayer()
  if (stored) warmPagePlayer(stored.playerId)
  void catalogInnertube()
    .then((client) => {
      const context = client.session.context as unknown as InnertubeContext
      warmPoTokenSession(context.client.visitorData)
    })
    .catch(() => {})
  try {
    const gvsOrigin = localStorage.getItem(GVS_ORIGIN_KEY)
    if (gvsOrigin) prewarmEgress(gvsOrigin)
  } catch {}
}

let tunnelsOpen = false

// The tunnels to YouTube's check and to /player, ahead of their first requests. The first one brings the 620 KB of
// libcurl, so a page that only browses has them opened after its own answers.
const openTunnels = () => {
  if (tunnelsOpen || lineIsBusy() || loadedLib()?.isExtensionExposed()) return
  tunnelsOpen = true
  prewarmEgress('https://www.google.com')
  prewarmEgress('https://www.youtube.com')
  prewarmEgress(new URL(buildURL('GenerateIT', true)).origin)
}

export const resetInnertubeState = () => {
  catalogInnertube.reset()
  anonymousInnertube.reset()
  innertube.reset()
  resolvedCatalog = undefined
  playbackResponseCache.clear()
  fastResponseCache.clear()
  playerCache.clear()
  ownSession = undefined
  tunnelsOpen = false
  pagePlayers.clear()
  pagePlayerSts.clear()
  playerStsListeners.clear()
  lastPlayerId = undefined
  lastResolvedPlayer = undefined
  lastResolvedRevision = -1
  persistedPlayerHint = false
}

const pagePlayers = new Map<string, () => Promise<Player>>()
const pagePlayerSts = new Map<string, { sts: number, final: boolean }>()
const playerStsListeners = new Map<string, Map<(sts: number) => void, number>>()
let lastPlayerId: string | undefined
type PlayerHint = { playerId: string, signatureTimestamp: number }
let lastResolvedPlayer: PlayerHint | undefined
let lastResolvedRevision = -1
let persistedPlayerHint = false

const extractBaseJsSts = (text: string): number | undefined => {
  const matched = text.match(/\bsignatureTimestamp\s*:\s*(\d+)/)?.[1]
  if (!matched) return undefined
  const parsed = Number(matched)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined
}

const emitPlayerSts = (pageId: string, sts: number, final: boolean) => {
  if (!(sts > 0)) return
  pagePlayerSts.set(pageId, { sts, final })
  const listeners = playerStsListeners.get(pageId)
  if (!listeners) return
  if (final) playerStsListeners.delete(pageId)
  for (const [listener, lastSts] of Array.from(listeners)) {
    if (lastSts === sts) continue
    listeners.set(listener, sts)
    listener(sts)
  }
}

const persistResolvedPlayer = (playerId: string, player: Player) => {
  if (player.signature_timestamp > 0) {
    lastResolvedPlayer = { playerId, signatureTimestamp: player.signature_timestamp }
    lastResolvedRevision = lastPlayerClearRevision()
    if (writeLastPlayer(playerId, player.signature_timestamp, Boolean(loadedLib()?.isExtensionExposed()))) {
      persistedPlayerHint = true
    }
  }
}

const currentPlayerHint = () => {
  if (lastResolvedPlayer && lastResolvedRevision !== lastPlayerClearRevision()) {
    lastResolvedPlayer = undefined
    persistedPlayerHint = false
  }
  const stored = readLastPlayer()
  if (stored) {
    persistedPlayerHint = true
    return stored
  }
  if (persistedPlayerHint) {
    // clearLastPlayer() cleared localStorage (resetIdentity or playback refresh), so drop the in-memory hint too.
    lastResolvedPlayer = undefined
    persistedPlayerHint = false
    return undefined
  }
  return lastResolvedPlayer
}

const playerHint = () => currentPlayerHint() ?? knownPlayer()

const loadPagePlayer = (pageId: string, onSts?: (sts: number) => void) => {
  lastPlayerId = pageId
  const revision = lastPlayerClearRevision()
  if (onSts) {
    const known = pagePlayerSts.get(pageId)
    let notifiedSts = -1
    if (known !== undefined && known.sts > 0) {
      notifiedSts = known.sts
      onSts(known.sts)
    }
    if (!known?.final) {
      const listeners = playerStsListeners.get(pageId) ?? new Map<(sts: number) => void, number>()
      listeners.set(onSts, notifiedSts)
      playerStsListeners.set(pageId, listeners)
    }
  }
  let build = pagePlayers.get(pageId)
  if (!build) {
    build = keepOnSuccess(async () => {
      let earlyEmittedSts: number | undefined
      const playerFetch: typeof youtubeFetch = async (input, init) => {
        const response = await youtubeFetch(input, init)
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        if (!response.ok || !/\/s\/player\/[\w-]+\/.*\/base\.js(?:$|\?)/.test(url)) {
          return response
        }
        const text = await response.text()
        const parsedSts = extractBaseJsSts(text)
        if (parsedSts !== undefined) {
          earlyEmittedSts = parsedSts
          emitPlayerSts(pageId, parsedSts, false)
        }
        return new Response(text, { status: response.status, statusText: response.statusText, headers: response.headers })
      }
      const player = await loadKnownPlayer(pageId, youtubeFetch, playerCache).catch(() => undefined)
        ?? await searchPlayer(pageId, playerFetch, playerCache).catch(() => undefined)
        ?? await Player.create(playerCache, playerFetch, undefined, pageId)
      precompilePlayerProcessor(player)
      if (player.signature_timestamp > 0) {
        if (player.signature_timestamp !== earlyEmittedSts) {
          emitPlayerSts(pageId, player.signature_timestamp, true)
        } else {
          pagePlayerSts.set(pageId, { sts: player.signature_timestamp, final: true })
          playerStsListeners.delete(pageId)
        }
      } else {
        playerStsListeners.delete(pageId)
      }
      return player
    })
    pagePlayers.set(pageId, build)
  }
  return build().then(
    (player) => {
      // YouTube can have refused it while it was on its way
      if (revision === lastPlayerClearRevision() && readLastPlayer()?.playerId !== pageId) persistResolvedPlayer(pageId, player)
      return player
    },
    (error: unknown) => {
      playerStsListeners.delete(pageId)
      throw error
    },
  )
}

/* The watch page names the exact player that deciphers its stream URLs (`PLAYER_JS_URL`); /iframe_api's player
   answered 403 to every request 7 of 7 times when it differed, and 0 of 78 matched (2026-11-05). Building the page's
   player directly avoids downloading and parsing an unused /iframe_api player on cold start. */
const decipherPlayer = async (pageId: string | undefined, started?: Promise<Player>) => {
  const source = started ?? (pageId ? loadPagePlayer(pageId) : undefined)
  if (!source) return (await innertube()).session.player!
  return source.catch(async (error: unknown) => {
    const fallback = (await innertube()).session.player!
    console.warn(`youtube: player ${pageId ?? 'prefetched'} failed to build, deciphering with ${fallback.player_id}`, error)
    return fallback
  })
}

const warmPagePlayer = (pageId: string) => {
  void loadPagePlayer(pageId).catch(() => {})
}

// youtubei.js keeps a visitor_data it is given, so a stored visitor is the catalog's and only a first visit waits for its
// own: YouTube remembers what was watched only for an id it gave
const catalogVisitor = async () => {
  const stored = readVisitorData()
  if (stored) return stored
  const client = await catalogInnertube()
  await ownSession
  return (client.session.context as unknown as InnertubeContext).client.visitorData
}

/**
 * Warms the BotGuard session and web player script from youtube.com while the viewer browses non-watch pages, so the
 * first video opened after start does not wait ~1 s for attestation and player compilation.
 */
export const warmPlaybackResources = () => {
  if (lineIsBusy()) {
    // the 620 KB of libcurl are the largest part of what a video starts with
    if (!loadedLib()?.isExtensionExposed()) prewarmEgress('https://www.youtube.com')
    return
  }
  // YouTube's own is 900 KB, so it waits until the one at hand is too old
  if (!warmChallengePage(catalogVisitor(), (pageId) => warmPagePlayer(playerHint()?.playerId ?? pageId))) return
  openTunnels()
  warmPoTokenSession('warmup')
}

/** For a video that begins past its first minute, which stands still until YouTube's check is through. Without a player at hand its own page brings the challenge. */
export const warmForLateStart = () => {
  if (playerHint()) warmChallengePage(undefined, undefined, lineIsBusy())
}

const playbackResponseCache = new Map<string, Promise<Record<string, unknown>>>()
type FastPlayerResult = { raw: Record<string, unknown>, playerId: string, signedIn: boolean }
const fastResponseCache = new Map<string, Promise<FastPlayerResult | undefined>>()
const prefetchedPlayerFor = new WeakMap<Promise<Record<string, unknown>>, () => Promise<Player> | undefined>()
type FastPathMeta = { used: false | 'initial' | 'matched', signedIn: boolean, stsAttempted?: boolean, playerId?: string }
const fastPathMeta = new WeakMap<Promise<Record<string, unknown>>, FastPathMeta>()

const playbackCacheKey = (videoId: string, playerParams?: string) =>
  playerParams ? `${videoId}\0${playerParams}` : videoId

const isMismatchedPlayerVariant = (jsUrl: string | undefined) =>
  Boolean(jsUrl && /\/player_es6_[^/]+\.vflset\//.test(jsUrl))

// YouTube numbers its players by the day, and a variant with three digits more: 20810001 beside 20810 (measured 2026-12-25)
const plainSts = (sts: number) => sts > 1_000_000 ? Math.floor(sts / 1_000) : sts

const needsStsMatchedPlayer = (raw: Record<string, unknown>, player: Player, jsUrl?: string) => {
  if (!player.signature_timestamp || player.signature_timestamp <= 0) return false
  const sts = pageStsOf(raw)
  if (sts !== undefined && sts !== player.signature_timestamp) return true
  return isMismatchedPlayerVariant(jsUrl ?? pageJsUrlOf(raw))
}

const askPlayer = (body: string, fields = '') => egressFetch(PLAYER_ENDPOINT + fields, {
  method: 'POST',
  headers: {
    'accept-language': INTERFACE_ACCEPT_LANGUAGE,
    'content-type': 'application/json',
    origin: 'https://www.youtube.com',
    referer: 'https://www.youtube.com/',
  },
  body: new TextEncoder().encode(body).buffer as ArrayBuffer,
  redirect: 'follow',
})

const readPlayerJson = async (response: Response) => {
  const raw = await response.json() as Record<string, unknown>
  const fromDevice = answerFromDevice.get(response)
  if (raw && typeof raw === 'object' && fromDevice !== undefined) answerFromDevice.set(raw, fromDevice)
  return raw
}

const fetchSignedOutPlayerJson = async (
  videoId: string,
  signatureTimestamp: number,
  early?: Promise<Response | undefined>,
): Promise<{ raw?: Record<string, unknown>, staleStatus?: boolean }> => {
  // only the extension fetches what that answer names from this browser's address, and in Firefox it shows late
  if (early) await startPlatform()
  const extExposed = Boolean(loadedLib()?.isExtensionExposed())
  if (early && !extExposed) {
    void early.then((response) => response?.body?.cancel().catch(() => {})).catch(() => {})
  }
  const body = fastPlayerRequestBody(videoId, signatureTimestamp)
  const response = (extExposed ? await early : undefined) ?? await (extExposed
    ? Promise.resolve(youtubeFetch(PLAYER_ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
      })).catch(() => undefined)
    : Promise.resolve(askPlayer(body)).catch(() => undefined))
  if (!response) return {}
  if (!response.ok) {
    void response.body?.cancel().catch(() => {})
    return { staleStatus: response.status === 400 || response.status === 403 || response.status === 404 }
  }
  let raw: Record<string, unknown>
  try {
    raw = await readPlayerJson(response)
  } catch {
    return {}
  }
  return isAnswered(raw) ? { raw } : {}
}

const askPlayerSignedIn = async (client: Innertube, videoId: string, signatureTimestamp: number | undefined) => {
  const { data } = await client.actions.execute('/player', {
    videoId,
    racyCheckOk: true,
    contentCheckOk: true,
    playbackContext: { contentPlaybackContext: { signatureTimestamp } },
  })
  return data as Record<string, unknown>
}

const fetchSignedInPlayerJson = async (videoId: string, signatureTimestamp: number) => {
  try {
    const raw = await askPlayerSignedIn(resolvedCatalog ?? await catalogInnertube(), videoId, signatureTimestamp)
    return isAnswered(raw) ? raw : undefined
  } catch {
    return undefined
  }
}

const fetchStsMatchedPlayerByTimestamp = async (videoId: string, signatureTimestamp: number) => {
  if (!(signatureTimestamp > 0)) return undefined
  if (hasSessionCookie()) {
    const raw = await fetchSignedInPlayerJson(videoId, signatureTimestamp)
    return raw ? { raw, signedIn: true } : undefined
  }
  const { raw } = await fetchSignedOutPlayerJson(videoId, signatureTimestamp)
  return raw ? { raw, signedIn: false } : undefined
}

const fetchStsMatchedPlayerResponse = (videoId: string, player: Player) =>
  fetchStsMatchedPlayerByTimestamp(videoId, player.signature_timestamp)

const fetchFastPlayerResponse = async (videoId: string, { playerId, signatureTimestamp }: PlayerHint): Promise<FastPlayerResult | undefined> => {
  const revision = lastPlayerClearRevision()
  const signedIn = hasSessionCookie()
  const early = takeEarlyPlayerPrefetch(videoId)
  if (early && signedIn) {
    void early.then((response) => response?.body?.cancel().catch(() => {})).catch(() => {})
  }
  // 175 KB and more where this browser does not have it, so the answer does not wait for it
  warmPagePlayer(playerId)
  const { raw, staleStatus } = signedIn
    ? { raw: await fetchSignedInPlayerJson(videoId, signatureTimestamp) }
    : await fetchSignedOutPlayerJson(videoId, signatureTimestamp, early)
  if (staleStatus) {
    clearLastPlayer()
    return undefined
  }
  // YouTube can have refused that player for another video meanwhile
  if (!raw || revision !== lastPlayerClearRevision()) return undefined
  writeLastPlayer(playerId, signatureTimestamp, Boolean(loadedLib()?.isExtensionExposed()))
  return { raw, playerId, signedIn }
}

const fetchFresh: typeof youtubeFetch = (input, init) =>
  youtubeFetch(input, { ...init, headers: { ...Object.fromEntries(new Headers(init?.headers)), ...freshHeaders() } })

const namedPlayer = async (fetch: typeof youtubeFetch) => {
  const response = await fetch('https://www.youtube.com/iframe_api')
  const playerId = (await response.text()).match(/player\\\/([\w-]+)\\\//)?.[1]
  if (!playerId) throw new Error('youtube: /iframe_api names no player')
  return playerId
}

/* YouTube can refuse the watch page and still answer /player: 89 of 192 first visits got a redirect to a page that asks
   whether a person is there (measured 2026-12-23). The video then starts from /player, as every later one does, with the
   player YouTube names to any site. */
const readWithoutWatchPage = async (videoId: string) => {
  const playerId = await namedPlayer(youtubeFetch).catch(() => namedPlayer(fetchFresh))
  const player = await loadPagePlayer(playerId)
  const matched = await fetchStsMatchedPlayerResponse(videoId, player)
  return matched && { ...matched, player, playerId }
}

// When /watch streams a variant player bundle (e.g. player_es6_tcl.vflset with STS 20788001) while youtubei.js
// deciphers with player_es6.vflset (STS 20788), switch immediately to an explicit STS-matched /player response so
// googlevideo.com does not reject deciphered URLs with 403, while letting /watch finish streaming window.ytAtN.
const readWatchWithStsRecovery = async (
  videoId: string,
  playerParams: string | undefined,
  onPlayer: (started: Promise<Player>, pageId: string) => void,
  onStsMatched: (signedIn: boolean, pageId: string) => void,
  onStsAttempt: () => void,
): Promise<Record<string, unknown>> => {
  const earlyMatch = Promise.withResolvers<{ raw: Record<string, unknown>, signedIn: boolean, pageId: string } | undefined>()
  void earlyMatch.promise.catch(() => {})
  let matchedPromise: Promise<{ raw: Record<string, unknown>, signedIn: boolean, pageId: string } | undefined> | undefined

  const watchRaw = fetchPlayerResponse(
    videoId,
    playerParams ? catalogVisitor() : undefined,
    playerParams,
    (pageId, jsUrl, pageSts) => {
      if (isMismatchedPlayerVariant(jsUrl) && !matchedPromise) {
        onStsAttempt()
        const playerRef: { promise?: Promise<Player> } = {}
        let matchedForSts: number | undefined
        let activeMatch: Promise<{ raw: Record<string, unknown>, signedIn: boolean, pageId: string } | undefined> | undefined
        const beginStsMatch = (sts: number) => {
          if (!(sts > 0)) return undefined
          if (activeMatch && matchedForSts === sts) return activeMatch
          matchedForSts = sts
          activeMatch = fetchStsMatchedPlayerByTimestamp(videoId, sts)
            .then((matched) => {
              if (!matched) return undefined
              openMediaTunnel(matched.raw)
              return { ...matched, pageId }
            })
            .catch(() => undefined)
          void Promise.all([activeMatch, playerRef.promise]).then(([matched, player]) => {
            if (matched && matchedForSts === sts && player?.signature_timestamp === sts) {
              earlyMatch.resolve(matched)
            }
          }).catch(() => {})
          return activeMatch
        }
        const started = loadPagePlayer(pageId, (sts) => {
          void beginStsMatch(sts)
        })
        playerRef.promise = started
        void started.catch(() => {})
        onPlayer(started, pageId)
        matchedPromise = started
          .then((player) => {
            if (!(player.signature_timestamp > 0)) return undefined
            return beginStsMatch(player.signature_timestamp)
          })
          .catch(() => undefined)
        // the answer comes beside the 900 KB of the player, which ask again should they say another
        void pageSts.then((sts) => beginStsMatch(plainSts(sts)))
      } else {
        const started = loadPagePlayer(pageId)
        void started.catch(() => {})
        onPlayer(started, pageId)
      }
    },
  )
  void watchRaw.catch(() => {})

  try {
    const winner = await Promise.race([
      watchRaw.then((raw) => ({ kind: 'watch' as const, raw })),
      earlyMatch.promise.then((matched) => ({ kind: 'matched' as const, matched })),
    ])
    if (winner.kind === 'matched' && winner.matched) {
      onStsMatched(winner.matched.signedIn, winner.matched.pageId)
      return winner.matched.raw
    }
    if (matchedPromise) {
      const matched = await matchedPromise
      if (matched) {
        onStsMatched(matched.signedIn, matched.pageId)
        return matched.raw
      }
    }
    const raw = winner.kind === 'watch' ? winner.raw : await watchRaw
    if (takesForProgram(raw) && !directLogin(raw)) throw refusedWith(readRefusal(raw))
    return raw
  } catch (error) {
    if (isWatchPageNotFound(error)) throw error
    const started = await readWithoutWatchPage(videoId).catch(() => undefined)
      ?? (!hasSessionCookie() && await leaveServer() ? await readWithoutWatchPage(videoId).catch(() => undefined) : undefined)
    if (!started) {
      const refusal = await askRefusal(videoId).catch(() => undefined)
      if (refusal?.final || refusal?.manualRetry) throw refusedWith(refusal)
      // Once the page and the status check agree, restarting the engine only repeats the same sign-in request.
      const prompt = playbackRefusal(error)
      if (prompt && isLoginPrompt(prompt) && isLoginPrompt(refusal)) {
        throw refusedWith({ ...prompt, signIn: true, manualRetry: true })
      }
      throw error
    }
    onPlayer(Promise.resolve(started.player), started.playerId)
    onStsMatched(started.signedIn, started.playerId)
    return started.raw
  } finally {
    earlyMatch.resolve(undefined)
  }
}

const getOrStartFastPlayer = (key: string, videoId: string, hint: PlayerHint) => {
  const existing = fastResponseCache.get(key)
  if (existing) return existing
  const pending = fetchFastPlayerResponse(videoId, hint).then(
    (fast) => {
      if (!fast && fastResponseCache.get(key) === pending) fastResponseCache.delete(key)
      if (fast) {
        warmChallengePage(undefined, undefined, lineIsBusy())
        warmPoTokenSession(videoId)
      }
      return fast
    },
    () => {
      if (fastResponseCache.get(key) === pending) fastResponseCache.delete(key)
      return undefined
    },
  )
  fastResponseCache.set(key, pending)
  if (fastResponseCache.size > 12) {
    const oldest = fastResponseCache.keys().next().value
    if (oldest !== undefined && oldest !== key) fastResponseCache.delete(oldest)
  }
  return pending
}

/* A video starts from /player with the signatureTimestamp of the player at hand, which spares 2 MB of /watch and
   player_es6_tcl's other timestamp. Signed out it names no visitor and no params, for no ad backoff, and so does not count
   toward that visitor's Home. Without a young player, or once YouTube refused it, the watch page is read: without
   X-Goog-Visitor-Id on plain opens (it brought pre-roll ads on 16 of 18), as the catalog's visitor with a card's pp. */
export function prefetchInitialPlayerResponse(videoId: string, playerParams?: string, skipFastPath?: boolean): Promise<Record<string, unknown>>
export function prefetchInitialPlayerResponse(
  videoId: string,
  playerParams: string | undefined,
  skipFastPath: boolean,
  options: { fastOnly?: boolean },
): Promise<Record<string, unknown> | undefined>
export function prefetchInitialPlayerResponse(
  videoId: string,
  playerParams?: string,
  skipFastPath = false,
  options?: { fastOnly?: boolean },
): Promise<Record<string, unknown> | undefined> {
  const key = playbackCacheKey(videoId, playerParams)
  const cached = playbackResponseCache.get(key)
  if (cached) return cached
  if (options?.fastOnly) {
    const hint = skipFastPath ? undefined : playerHint()
    return hint ? getOrStartFastPlayer(key, videoId, hint).then((fast) => fast?.raw) : Promise.resolve(undefined)
  }
  let startedPlayer: Promise<Player> | undefined
  const fastMeta: FastPathMeta = { used: false, signedIn: false }
  const promise = (async () => {
    openTunnels()
    const hint = skipFastPath ? undefined : playerHint()
    if (hint) {
      const fast = await getOrStartFastPlayer(key, videoId, hint)
      if (fast) {
        fastMeta.used = 'initial'
        fastMeta.signedIn = fast.signedIn
        fastMeta.playerId = fast.playerId
        return fast.raw
      }
    }
    warmPoTokenSession(videoId)
    return readWatchWithStsRecovery(
      videoId,
      playerParams,
      (started, pageId) => {
        startedPlayer = started
        fastMeta.playerId ??= pageId
      },
      (signedIn, pageId) => {
        fastMeta.used = 'matched'
        fastMeta.signedIn = signedIn
        fastMeta.playerId = pageId
      },
      () => {
        fastMeta.stsAttempted = true
      },
    )
  })()
  fastPathMeta.set(promise, fastMeta)
  prefetchedPlayerFor.set(promise, () => startedPlayer)
  playbackResponseCache.set(key, promise)
  promise.catch(() => {
    if (playbackResponseCache.get(key) === promise) playbackResponseCache.delete(key)
  })
  if (playbackResponseCache.size > 6) {
    const oldest = playbackResponseCache.keys().next().value
    if (oldest !== undefined && oldest !== key) playbackResponseCache.delete(oldest)
  }
  return promise
}

type BeaconFormat = Pick<YoutubeFormat, 'itag' | 'has_audio' | 'has_video'>

const registerPlayback = async (raw: Record<string, unknown>, nonce: string, formats: BeaconFormat[], visitorData: string, surface?: 'shortspage') => {
  const base = (raw as {
    playbackTracking?: { videostatsPlaybackUrl?: { baseUrl?: string } }
  }).playbackTracking?.videostatsPlaybackUrl?.baseUrl
  if (!base) return
  const url = new URL(base)
  url.searchParams.set('ver', '2')
  url.searchParams.set('cpn', nonce)
  if (surface) url.searchParams.set('el', surface)
  const audio = formats.find((format) => format.has_audio && !format.has_video)
  const video = formats.find((format) => format.has_video)
  if (audio) url.searchParams.set('afmt', String(audio.itag))
  if (video) url.searchParams.set('fmt', String(video.itag))
  // signed in, the session lane sends it to www.youtube.com, as a brand channel with its header (lanes.ts)
  const response = await youtubeFetch(url, { method: 'POST', headers: { 'X-Goog-Visitor-Id': visitorData } })
  if (!response.ok) console.warn(`youtube: playback registration returned ${response.status}`)
}

/* A playback counts for whom YouTube issued its tracking addresses to.

   Signed out, that is the visitor an answer was read as, and a playback's own is read as nobody (see
   fastPlayerRequestBody), so the address is asked for once more by name, alone: 400 bytes. Without one counted playback
   YouTube suggests nothing on Home. Asked from this browser itself, 1 video of 4 was answered (measured 2026-12-25).

   Signed in, a brand channel's is filed only from addresses issued to that channel. The watch page is the account's own
   channel's whatever X-Goog-PageId says, and a registration from it sent as the brand landed in neither channel's
   history; one from a /player answer the session lane read as the brand landed in the brand's within a minute (measured
   2026-11-20). Without a signature timestamp, the account's own /player answer that day was "The page needs to be
   reloaded", with no tracking. */
const trackingAnswer = async (
  videoId: string,
  raw: Record<string, unknown>,
  visitorData: string,
  client: Innertube,
  signatureTimestamp: () => Promise<number | undefined>,
) => {
  if (!hasSessionCookie()) {
    try {
      const body = fastPlayerRequestBody(videoId, await signatureTimestamp() ?? 0, visitorData)
      const response = await askPlayer(body, '&$fields=playbackTracking/videostatsPlaybackUrl')
      const answer = await response.json() as Record<string, unknown>
      if (answer.playbackTracking) return answer
    } catch {}
    return raw
  }
  if (readChannel() === undefined && readAuthUser() === undefined) return raw
  return askPlayerSignedIn(client, videoId, await signatureTimestamp())
}

const beaconFormats = (raw: Record<string, unknown>): BeaconFormat[] => {
  const adaptive = (raw as {
    streamingData?: { adaptiveFormats?: { itag?: number, mimeType?: string }[] }
  }).streamingData?.adaptiveFormats ?? []
  return adaptive.flatMap((format) => {
    if (!format.itag || !format.mimeType) return []
    return [{
      itag: format.itag,
      has_video: format.mimeType.startsWith('video'),
      has_audio: format.mimeType.startsWith('audio'),
    }]
  })
}

const isHdrFormat = (format: YoutubeFormat) =>
  /\bHDR\b/i.test(format.quality_label ?? '')
  || /SMPTEST2084|ARIB_STD_B67/i.test(format.color_info?.transfer_characteristics ?? '')

/* `init_range` is required for VOD and absent for live or post-live DVR VOD. It still gates regular VOD
   on purpose: letting range-less formats through alongside ranged ones admits entries the SegmentBase VOD
   manifest cannot describe and playback stops before the first frame. */
const playbackFormat = (format: YoutubeFormat, allowRangeless: boolean): PlaybackFormat | undefined => {
  if (!format.mime_type) return undefined
  if (!allowRangeless && !format.init_range) return undefined
  const sabr = buildSabrFormat(format as never)
  const key = FormatKeyUtils.fromFormat(sabr)
  if (!key) return undefined
  return {
    key,
    itag: format.itag,
    mimeType: format.mime_type,
    bitrate: format.average_bitrate ?? format.bitrate,
    width: format.width,
    height: format.height,
    qualityLabel: format.quality_label,
    fps: typeof format.fps === 'number' && Number.isFinite(format.fps) && format.fps > 0 ? format.fps : undefined,
    hdr: isHdrFormat(format) || undefined,
    audioTrackId: format.audio_track?.id,
    audioTrackName: format.audio_track?.display_name,
    isOriginal: format.is_original || undefined,
    isAutoDubbed: format.is_auto_dubbed || undefined,
    isDrc: format.is_drc || undefined,
    language: format.language ?? undefined,
    audioChannels: format.audio_channels,
    initRange: format.init_range,
    indexRange: format.index_range,
    targetDurationMs: format.target_duration_sec ? format.target_duration_sec * 1_000 : undefined,
  }
}

export type SabrSource = {
  videoId: string
  /** A preliminary sign-in prompt to show if the public page's stream also refuses to start. */
  startupLogin?: PlaybackRefusal
  isLive: boolean
  durationMs: number
  lengthSeconds?: number
  manifest: string
  streamingUrl: string
  ustreamerConfig: string
  formats: SabrFormat[]
  playbackFormats: PlaybackFormat[]
  storyboards: Storyboard[]
  captions: CaptionSource[]
  translations: TranslationLanguage[]
  endScreen: EndScreenElement[]
  /** Its picture is a ball laid flat, to look around in. */
  spherical?: boolean
  // the card params the page was read with; unset for a plain read, including the one after params whose answer did not play
  playerParams?: string
  clientInfo: Record<string, unknown>
  mint(): Promise<string>
  mintWithKind?(options?: { startTimeMs?: number }): Promise<{ token: string, kind: 'session' | 'stored' | 'cold' }>
  enableColdStart?(): void
  upgradeColdMint?(): Promise<boolean>
  recoverMint(): Promise<void>
  clearStoredToken?(): void
  /** Tells YouTube that it starts to play, which whoever plays it does once: what is saved or kept is not watched. */
  registerPlayback?: (surface?: 'shortspage') => void
}

const plays = (raw: Record<string, unknown>) => (raw.playabilityStatus as { status?: string } | undefined)?.status === 'OK'

// a card's params work for their own video only: on another, the answer was unplayable with no formats (2026-11-10)
const playsWithParams = (raw: Record<string, unknown>) =>
  plays(raw) && Boolean((raw.streamingData as { serverAbrStreamingUrl?: string } | undefined)?.serverAbrStreamingUrl)

const onViewerDevice = (raw: object) => answerFromDevice.get(raw) ?? loadedLib()?.isExtensionExposed()

const directLogin = (raw: Record<string, unknown>) =>
  (raw.playabilityStatus as { status?: string } | undefined)?.status === 'LOGIN_REQUIRED'
  && !hasSessionCookie() && onViewerDevice(raw)

const isAnswered = (raw: Record<string, unknown>) =>
  playsWithParams(raw) || directLogin(raw) || isComing(raw.playabilityStatus as { status?: string } | undefined) || refusesPlace(raw)

// "Sign in to confirm you're not a bot", which it says of any video, and to one in five who ask (measured 2026-12-26)
const takesForProgram = (raw: Record<string, unknown>) =>
  !hasSessionCookie() && (raw.playabilityStatus as { status?: string } | undefined)?.status === 'LOGIN_REQUIRED' && !readRefusal(raw).final

const askFromHere = async (videoId: string) => {
  const body = fastPlayerRequestBody(videoId, playerHint()?.signatureTimestamp ?? 0)
  const response = await askThroughFrame(`${PLAYER_ENDPOINT}&$fields=playabilityStatus`, simpleRequest('POST', body, AbortSignal.timeout(DIRECT_PATIENCE_MS)))
  return await response.json() as Record<string, unknown>
}

/**
 * Why YouTube does not play a video, in its own words where they are true of the viewer. What it refuses for where FKN's
 * server is, the viewer's browser asks once more itself, though not for an account (privacy.tsx). No other refusal there
 * tells of the video: to an address that it does not trust, YouTube says of nearly every one that a person has to sign in,
 * or that it isn't available (measured 2026-12-26).
 */
const refusalOf = async (videoId: string, raw: Record<string, unknown>): Promise<PlaybackRefusal> => {
  const refusal = readRefusal(raw)
  if (!refusal.final && directLogin(raw)) return { ...refusal, signIn: true, manualRetry: true }
  const signedIn = hasSessionCookie()
  // FKN's page, which holds an account's session, asks from FKN's server with the extension too
  const askedFromHere = loadedLib()?.isExtensionExposed() && !(signedIn && readAuthSource() === 'cloud')
  if (askedFromHere || !refusesPlace(raw)) return refusal
  const own = signedIn || isSandboxOrigin() || directPauses() ? undefined : await askFromHere(videoId).catch(() => undefined)
  return own && refusesPlace(own) ? readRefusal(own) : { status: refusal.status, title: NOT_IN_FTUBE, final: true }
}

/**
 * Why YouTube does not play a video, in 150 to 750 bytes, or undefined when it does. Asked the way the video itself
 * comes, since YouTube can refuse at one address, or to one account, what it plays at another.
 */
export const askRefusal = async (videoId: string): Promise<PlaybackRefusal | undefined> => {
  const signatureTimestamp = playerHint()?.signatureTimestamp ?? 0
  const raw = hasSessionCookie()
    ? await askPlayerSignedIn(resolvedCatalog ?? await catalogInnertube(), videoId, signatureTimestamp)
    : await readPlayerJson(await askPlayer(fastPlayerRequestBody(videoId, signatureTimestamp), '&$fields=playabilityStatus'))
  return plays(raw) ? undefined : refusalOf(videoId, raw)
}

const fetchPreviewPlayerResponse = async (
  videoId: string,
  playerParams: string | undefined,
  client: Innertube,
): Promise<{ raw: Record<string, unknown>, player: Player, playerId: string } | undefined> => {
  const playerId = lastPlayerId
  if (!playerId) return undefined
  const build = pagePlayers.get(playerId)
  if (!build) return undefined
  try {
    const player = await build()
    if (!player.signature_timestamp) return undefined
    const payload = {
      videoId,
      ...(playerParams ? { params: playerParams } : {}),
      racyCheckOk: true,
      contentCheckOk: true,
      playbackContext: { contentPlaybackContext: { signatureTimestamp: player.signature_timestamp } },
    }
    let raw: Record<string, unknown>
    if (hasSessionCookie()) {
      const { data } = await client.actions.execute('/player', payload)
      raw = data as Record<string, unknown>
    } else {
      // Signed out, /player goes over the media lane (extension or WebVPN) rather than direct CORS so
      // serverAbrStreamingUrl is issued for the same egress IP that fetches googlevideo.com, avoiding
      // two cross-region SABR redirect hops (~800 ms on WebVPN).
      const context = client.session.context as unknown as InnertubeContext
      const body = new TextEncoder().encode(JSON.stringify({ context, ...payload }))
      const response = await egressFetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
        method: 'POST',
        headers: {
          'accept-language': INTERFACE_ACCEPT_LANGUAGE,
          'content-type': 'application/json',
          origin: 'https://www.youtube.com',
          referer: 'https://www.youtube.com/',
          'x-goog-visitor-id': context.client.visitorData,
        },
        body: body.buffer,
        redirect: 'follow',
      })
      if (!response.ok) return undefined
      raw = await readPlayerJson(response)
    }
    return playsWithParams(raw) || directLogin(raw) ? { raw, player, playerId } : undefined
  } catch {
    return undefined
  }
}

// The quick startup answer can disagree with the ordinary signed-out page in Desktop. Only accept
// an explicit OK for this video from the viewer's own connection. A failed check keeps the prompt.
const checkWatchPage = async (videoId: string, playerParams: string | undefined, login: PlaybackRefusal) => {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const page = await Promise.race([
    fetchPlayerResponse(videoId, playerParams ? catalogVisitor() : undefined, playerParams, undefined, controller.signal).catch(() => undefined),
    new Promise<undefined>(resolve => {
      timer = setTimeout(() => {
        controller.abort()
        resolve(undefined)
      }, 12_000)
    }),
  ]).finally(() => clearTimeout(timer))
  if (!page || hasSessionCookie() || !onViewerDevice(page)) throw refusedWith(login)
  if (!plays(page)) {
    const status = page.playabilityStatus as { status?: string } | undefined
    if (status?.status) {
      const reason = readRefusal(page)
      if (reason.final || isComing(reason)) throw refusedWith(reason)
    }
    throw refusedWith(login)
  }
  const details = page.videoDetails as { videoId?: string, isPrivate?: boolean } | undefined
  if (details?.videoId !== videoId || details.isPrivate || !playsWithParams(page)) throw refusedWith(login)
  return page
}

/**
 * A SABR session's source, off the video's watch page. A card's hover preview, or a click on the card, passes its
 * inline playback params, and the page is read afresh with them and the catalog's visitor; an answer to them that does
 * not play is read again as the plain page without a visitor header. The plain page an intent prefetch read for the
 * click is neither used nor dropped.
 *
 * For a preview with a warmed web player, tries `/player` first when `playerParams` is
 * given or a signed-in session is active, and falls back to the watch page if `/player` cannot serve it.
 */
export const getSabrSource = async (
  videoId: string,
  playerParams?: string,
  purpose: 'playback' | 'preview' | 'refresh' | 'download' | 'fresh' = 'playback',
  previewMaxHeight?: number,
): Promise<SabrSource> => {
  const preview = purpose === 'preview'
  const forceWatchPage = purpose === 'fresh'
  let startupLogin: PlaybackRefusal | undefined
  let startedPlayer: Promise<Player> | undefined
  let catalogClient = resolvedCatalog
  let raw: Record<string, unknown>
  let rawPromise: Promise<Record<string, unknown>> | undefined
  let usedFastPath = false
  let signedInFastPlayer = false
  let stsAttempted = false
  let fastPlayerId: string | undefined
  // The WEB GVS/streaming poToken is bound to the VIDEO ID, not the visitor or datasync id; the botguard session itself stays visitor/attestation-bound.
  const mintIdentifier = videoId
  warmPoTokenSession(mintIdentifier)

  const previewClient = preview && lastPlayerId && (Boolean(playerParams) || hasSessionCookie())
    ? (catalogClient ?? await catalogInnertube())
    : undefined
  const previewAnswer = previewClient
    ? await fetchPreviewPlayerResponse(videoId, playerParams, previewClient)
    : undefined

  if (previewClient && previewAnswer) {
    catalogClient = previewClient
    raw = previewAnswer.raw
    startedPlayer = Promise.resolve(previewAnswer.player)
  } else {
    /* YouTube counts a playback toward the Home of the visitor its watch page was read as, and only when the
       registration names that visitor too (3 of 3 with both, 0 of 4 with either alone, measured 2026-11-10). Card reads
       carry playerParams (pp), which skip pre-roll holds, so they send the catalog's visitor while plain reads omit it. */
    const forceFastMeta: FastPathMeta = { used: false, signedIn: false }
    if (forceWatchPage) {
      rawPromise = readWatchWithStsRecovery(
        videoId,
        playerParams,
        (started, pageId) => {
          startedPlayer = started
          forceFastMeta.playerId ??= pageId
        },
        (signedIn, pageId) => {
          forceFastMeta.used = 'matched'
          forceFastMeta.signedIn = signedIn
          forceFastMeta.playerId = pageId
        },
        () => {
          forceFastMeta.stsAttempted = true
        },
      )
    } else {
      const cacheKey = playbackCacheKey(videoId, playerParams)
      rawPromise = prefetchInitialPlayerResponse(videoId, playerParams, preview)
      // Consumed and EVICTED: a session refresh or retry re-enters here needing fresh streaming URLs and must not reuse the cached response.
      playbackResponseCache.delete(cacheKey)
      fastResponseCache.delete(cacheKey)
    }
    void rawPromise.then(openMediaTunnel).catch(() => {})
    // Do not stall cold direct /watch or /shorts opens on catalogInnertube() (/sw.js_data + /config): playback
    // builds its DASH manifest and SABR URL off the watch page alone while catalog warms in the background.
    try {
      raw = await rawPromise
    } catch (error) {
      // Try the same video without card context once. A plain URL has no
      // playerParams, so a second 404 reaches the normal retry UI.
      if (playerParams && isWatchPageNotFound(error)) {
        return getSabrSource(videoId, undefined, purpose, previewMaxHeight)
      }
      throw error
    }
    const meta = forceWatchPage ? forceFastMeta : fastPathMeta.get(rawPromise)
    if (purpose === 'playback' && meta?.used === 'initial' && directLogin(raw)) {
      const login = await refusalOf(videoId, raw)
      if (!login.manualRetry) throw refusedWith(login)
      raw = await checkWatchPage(videoId, playerParams, login)
      startupLogin = login
    }
    usedFastPath = Boolean(meta?.used && !startupLogin)
    signedInFastPlayer = Boolean(meta?.signedIn)
    stsAttempted = Boolean(meta?.stsAttempted)
    fastPlayerId = meta?.playerId
    catalogClient = resolvedCatalog
  }
  if (directLogin(raw)) throw refusedWith(await refusalOf(videoId, raw))
  let playerPromise = decipherPlayer(
    pagePlayerOf(raw) ?? previewAnswer?.playerId ?? fastPlayerId,
    startedPlayer ?? (rawPromise ? prefetchedPlayerFor.get(rawPromise)?.() : undefined),
  )
  if (!startupLogin && !usedFastPath && !previewAnswer && !stsAttempted && (pageStsOf(raw) !== undefined || isMismatchedPlayerVariant(pageJsUrlOf(raw)))) {
    const resolvedPlayer = await playerPromise
    playerPromise = Promise.resolve(resolvedPlayer)
    if (needsStsMatchedPlayer(raw, resolvedPlayer)) {
      const matched = await fetchStsMatchedPlayerResponse(videoId, resolvedPlayer)
      if (matched) {
        raw = matched.raw
        usedFastPath = true
        signedInFastPlayer = matched.signedIn
        fastPlayerId = resolvedPlayer.player_id
        catalogClient = resolvedCatalog ?? catalogClient
      }
    }
  }
  const catalogReady = catalogClient ? Promise.resolve(catalogClient) : catalogInnertube()
  if (catalogClient) {
    warmPoTokenSession((catalogClient.session.context as unknown as InnertubeContext).client.visitorData)
  } else {
    void catalogReady.then((client) => {
      warmPoTokenSession((client.session.context as unknown as InnertubeContext).client.visitorData)
    }).catch(() => {})
  }
  const effectivePlayerParams = usedFastPath ? undefined : playerParams
  if (effectivePlayerParams && !playsWithParams(raw)) {
    return getSabrSource(videoId, undefined, purpose, previewMaxHeight)
  }
  const nonce = Utils.generateRandomString(16)
  const actions = catalogClient?.actions && 'session' in catalogClient.actions
    ? catalogClient.actions
    : ({ session: {} } as never)
  // before VideoInfo, whose own error for a video that no longer exists leaves out YouTube's reason
  if (!plays(raw)) throw refusedWith(await refusalOf(videoId, raw))
  const info = new YT.VideoInfo([{ data: raw } as never], actions, Utils.generateRandomString(16))
  const streaming = info.streaming_data
  /* `is_live` rather than `is_live_content`, which stays true for the VOD a finished stream leaves behind. */
  const isLive = info.basic_info?.is_live === true
  const isPostLiveDvr = (info.page?.[0] as { video_details?: { is_post_live_dvr?: boolean } } | undefined)?.video_details?.is_post_live_dvr === true
    || (raw as { videoDetails?: { isPostLiveDvr?: boolean } } | undefined)?.videoDetails?.isPostLiveDvr === true
  if (!streaming?.server_abr_streaming_url) throw new Error('youtube: SABR URL is missing')
  const rawFormats = playableFormats(streaming.adaptive_formats ?? [], { singleTrack: isLive }) as unknown as YoutubeFormat[]
  const hasInitRange = rawFormats.some((format) => Boolean(format.init_range))
  const isSequenceVod = !isLive && rawFormats.length > 0 && (isPostLiveDvr || !hasInitRange)
  const playbackFormats = rawFormats
    .map((format) => playbackFormat(format, isLive || isSequenceVod))
    .filter((format) => format !== undefined)
  if (rawFormats.length > 0 && playbackFormats.length === 0) throw new Error('youtube: no playable formats')
  const approxDurationMs = rawFormats.reduce((max, format) => {
    const value = Number(format.approx_duration_ms ?? 0)
    return Number.isFinite(value) && value > max ? value : max
  }, 0)
  const rawDurationMs = Number(info.basic_info?.duration ?? 0) * 1_000
  const durationMs = Number.isFinite(rawDurationMs) && rawDurationMs > 0 ? rawDurationMs : approxDurationMs
  const { microformat } = raw as { microformat?: { playerMicroformatRenderer?: { lengthSeconds?: string } } }
  // The manifest must advertise EXACTLY the formats the SABR session can serve, so it is filtered by format KEY rather than by itag: a DRC or dubbed audio track shares itag 251 with the plain one and differs only in xtags.
  // Only the best audio per track goes in the manifest (see manifestFormats); SABR keeps every audio format, and downloads every format.
  const shown = shownFormats(playbackFormats)
  let allowedKeys = new Set(manifestFormats(shown).map((format) => format.key))
  // Hover previews are pinned to one video + one audio format (ABR off, no quality/track menu), so emit a 2-track DASH
  // manifest instead of serializing and probing ~35 unused representations.
  if (preview && !isLive && previewMaxHeight !== undefined) {
    const selectedVideo = pickInitialVideoFormat(
      shown.filter((format) => format.width && format.height),
      { maxHeight: previewMaxHeight },
    )
    const selectedAudio = pickAudioFormat(
      playbackFormats.filter((format) => !format.width && MediaSource.isTypeSupported(format.mimeType)),
      { language: getSettings().audioLanguage },
    )
    if (selectedVideo && selectedAudio) {
      allowedKeys = new Set([selectedVideo.key, selectedAudio.key])
    }
  }
  const triggerRegistration = (surface?: 'shortspage') => {
    void (async () => {
      const visitorData = await catalogVisitor()
      // read by the name of whom it counts for already
      const named = signedInFastPlayer || (!hasSessionCookie() && effectivePlayerParams)
      const answer = named ? raw : await trackingAnswer(
        videoId,
        raw,
        visitorData,
        catalogClient ?? await catalogReady,
        () => playerPromise.then((player) => player.signature_timestamp),
      )
      await registerPlayback(answer, nonce, beaconFormats(raw), visitorData, surface)
    })().catch(() => {})
  }
  const sequenceManifest = () => {
    const allowed = playbackFormats.filter((format) => allowedKeys.has(format.key))
    return buildVodManifest({
      videoFormats: allowed.filter((format) => Boolean(format.width && format.height)),
      audioFormats: allowed.filter((format) => !format.width),
      durationMs,
      targetMs: allowed.find((format) => format.targetDurationMs)?.targetDurationMs,
    })
  }
  // for the manifest alone, which youtubei.js makes of these
  evenAudioBitrates(rawFormats)
  const [manifest, decipheredUrl] = await Promise.all([
    isLive
      ? Promise.resolve('')
      : isSequenceVod
        ? Promise.resolve(sequenceManifest())
        : info.toDash({
            format_filter: (format: YoutubeFormat) => {
              const key = FormatKeyUtils.fromFormat(buildSabrFormat(format as never))
              return !key || !allowedKeys.has(key)
            },
            manifest_options: { is_sabr: true, include_thumbnails: false },
          } as never),
    playerPromise.then((player) => player.decipher(streaming.server_abr_streaming_url)),
  ])
  const url = new URL(decipheredUrl)
  url.searchParams.set('alr', 'yes')
  url.searchParams.set('cpn', nonce)
  const ustreamerConfig = info.player_config?.media_common_config?.media_ustreamer_request_config?.video_playback_ustreamer_config
  if (!ustreamerConfig) throw new Error('youtube: ustreamer configuration is missing')
  const activeContext = (catalogClient ?? resolvedCatalog)?.session.context as unknown as InnertubeContext | undefined
  let allowColdStart = false
  let sawColdMint = false
  let coldUpgradeDone = false
  let coldUpgradeInFlight: Promise<boolean> | undefined
  const mintWithKind = async (options?: { startTimeMs?: number }): Promise<{ token: string, kind: 'session' | 'stored' | 'cold' }> => {
    let kind: 'session' | 'stored' | 'cold' = 'cold'
    const effectiveColdStart = allowColdStart
      && (options?.startTimeMs === undefined || options.startTimeMs <= COLD_START_MAX_MS)
    const token = await mintPoToken(mintIdentifier, {
      allowColdStart: effectiveColdStart,
      onMintKind: (resolved) => {
        kind = resolved
        if (resolved === 'cold') sawColdMint = true
        else allowColdStart = false
      },
    })
    return { token, kind }
  }
  return {
    videoId,
    startupLogin,
    isLive,
    durationMs,
    lengthSeconds: isLive ? undefined : Number(microformat?.playerMicroformatRenderer?.lengthSeconds) || undefined,
    manifest,
    streamingUrl: url.toString(),
    ustreamerConfig,
    formats: rawFormats.map((format) => buildSabrFormat(format as never)),
    playbackFormats,
    storyboards: parseStoryboards((raw as {
      storyboards?: { playerStoryboardSpecRenderer?: { spec?: string } }
    }).storyboards?.playerStoryboardSpecRenderer?.spec),
    captions: parseCaptionTracks(info.captions),
    translations: parseTranslationLanguages(info.captions),
    endScreen: parseEndScreen(raw),
    // MESH or EQUIRECTANGULAR in every size, for VR180 too (19 videos, 2026-12-26)
    spherical: rawFormats.some(({ projection_type: projection = 'RECTANGULAR' }) => projection !== 'RECTANGULAR'),
    playerParams: effectivePlayerParams,
    clientInfo: {
      clientName: activeContext
        ? Number((Constants.CLIENT_NAME_IDS as Record<string, string>)[activeContext.client.clientName])
        : Number(Constants.CLIENT_NAME_IDS.WEB),
      clientVersion: activeContext?.client.clientVersion ?? WEB_CLIENT_VERSION,
      osName: activeContext?.client.osName ?? '',
      osVersion: activeContext?.client.osVersion ?? '',
    },
    mint: () => mintWithKind().then(({ token }) => token),
    mintWithKind,
    enableColdStart: () => {
      if (!isLive) allowColdStart = true
    },
    upgradeColdMint: async () => {
      if (isLive) return false
      if (coldUpgradeInFlight) return coldUpgradeInFlight
      if (coldUpgradeDone) return hasLivePoTokenSession()
      if (!sawColdMint) return false
      allowColdStart = false
      const upgrade = awaitWarmPoTokenSession().then((ok) => {
        coldUpgradeDone = true
        return ok
      }).finally(() => {
        if (coldUpgradeInFlight === upgrade) coldUpgradeInFlight = undefined
      })
      coldUpgradeInFlight = upgrade
      return upgrade
    },
    recoverMint: async () => {
      allowColdStart = false
      await leaveServer()
      await recoverPoTokenSession()
    },
    clearStoredToken: () => clearStoredToken(mintIdentifier),
    registerPlayback: !preview || playerParams ? triggerRegistration : undefined,
  }
}

