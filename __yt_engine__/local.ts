import type { startAgentHost } from '../src/engine/agent-host'
import type { Platform } from '../src/engine/platform'
import type { EgressApi } from '../src/engine/protocol'
import type { Lane } from '../src/frame/lanes'
import type { FrameApi } from '../src/frame/protocol'

import { expose } from 'osra'

import { EGRESS_KEY } from '../src/engine/protocol'
import { clearSignedIn, readAuthUser, readChannel } from '../src/engine/signed-in'
import { connectAgent, pageCookie, pageFetch, reportEngine } from '../src/frame/agent'
import { resetPoTokenSession } from '../src/frame/botguard'
import { connectDirectEgress, egressFetch } from '../src/frame/egress'
import { createCatalogLane, createSessionLane, createYoutubeFetch } from '../src/frame/lanes'
import { readSession, realm } from '../src/frame/realm'
import { resetWatchPageState } from '../src/frame/watch-page'

const SESSION_READ_MS = 30_000
const ENGINE_STALE_ERROR = 'yt-client: engine start superseded'

let frameLoaded = false
let lastSignedIn: boolean | undefined
let activeOwner: symbol | undefined

export type LocalEngineHandle = {
  api: FrameApi
  signedIn: boolean
  close: () => void
}

/**
 * Boots the engine directly inside the app realm (no hidden iframe or extra JS realm), connecting direct extension
 * fetch and lazy libcurl/relay fallback to `platform` and the FKN attachment page bridge to `agentHost`.
 */
export const startLocalEngine = async ({
  platform,
  agentHost,
  direct,
  isCurrent = () => true,
}: {
  platform: Platform
  agentHost: Pick<ReturnType<typeof startAgentHost>, 'openBridge' | 'signedIn'>
  direct: boolean
  isCurrent?: () => boolean
}): Promise<LocalEngineHandle> => {
  if (!isCurrent()) throw new Error(ENGINE_STALE_ERROR)
  const owner = Symbol('local-engine')
  activeOwner = owner
  const isActive = () => isCurrent() && activeOwner === owner
  const stage = (value: string) => {
    if (isActive() && typeof document !== 'undefined') document.documentElement.dataset.stage = value
  }
  let egressPort: MessagePort | undefined
  let remotePromise: Promise<EgressApi> | undefined
  const abortIfStale = () => {
    if (isActive()) return
    egressPort?.close()
    egressPort = undefined
    remotePromise = undefined
    if (activeOwner === owner) activeOwner = undefined
    throw new Error(ENGINE_STALE_ERROR)
  }

  stage('bootstrap')
  const getRemote = () => {
    if (!isActive()) return Promise.reject(new Error(ENGINE_STALE_ERROR))
    if (!remotePromise) {
      egressPort = platform.openEgressPort()
      egressPort.start()
      remotePromise = expose<EgressApi>({}, { key: EGRESS_KEY, transport: { receive: egressPort, emit: egressPort } })
    }
    return remotePromise
  }

  const egressPrefix = `frame:${crypto.randomUUID().slice(0, 8)}`
  let egressSeq = 0
  connectDirectEgress(async (url, options, signal) => {
    if (!isActive()) throw new Error(ENGINE_STALE_ERROR)
    const viaExtension = await platform.extFetch(url, options, signal)
    if (viaExtension) return viaExtension
    if (!isActive()) throw new Error(ENGINE_STALE_ERROR)
    if (signal?.aborted) throw signal.reason
    const egressRequestId = `${egressPrefix}:${++egressSeq}`
    signal?.addEventListener('abort', () => {
      void getRemote().then((api) => api.cancelLibcurlFetch(egressRequestId)).catch(() => {})
    }, { once: true })
    return (await getRemote()).libcurlFetch(egressRequestId, url, options)
  })
  connectAgent(agentHost.openBridge())

  stage('session')
  const session = agentHost.signedIn ? await readSession(() => pageCookie(SESSION_READ_MS)) : { signedOut: false }
  abortIfStale()
  if (session.signedOut) clearSignedIn()
  realm.cookie = session.cookie
  realm.signedOut = false
  const nextSignedIn = realm.cookie !== undefined
  if (lastSignedIn !== undefined && lastSignedIn !== nextSignedIn) {
    await resetPoTokenSession({ dropPending: true })
    abortIfStale()
  }
  lastSignedIn = nextSignedIn

  const directFetch = direct ? (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init) : undefined
  const catalogLane = createCatalogLane({
    extFetch: platform.extFetch,
    relayFetch: async (url, options) => {
      if (!isActive()) throw new Error(ENGINE_STALE_ERROR)
      return (await getRemote()).fknFetch(url, options)
    },
  })
  const mediaLane: Lane = (url, { method, headers, body }, signal) =>
    egressFetch(url, { method, headers, body: body ?? null, redirect: 'follow' }, signal)
  realm.fetch = createYoutubeFetch({
    signedIn: nextSignedIn,
    direct: directFetch,
    catalog: catalogLane,
    session: createSessionLane(
      pageFetch,
      () => {
        realm.signedOut = true
        clearSignedIn()
      },
      session.cookie === undefined ? undefined : readChannel(),
      session.cookie === undefined ? undefined : readAuthUser(),
    ),
    media: mediaLane,
    report: (value) => reportEngine({ direct: value }),
  })
  // ANDROID_VR caption requests cannot use Web cookies or SAPISIDHASH, so keep a separate unauthenticated fetcher
  realm.anonymousFetch = createYoutubeFetch({
    signedIn: false,
    direct: directFetch,
    catalog: catalogLane,
    session: catalogLane,
    media: mediaLane,
    report: () => {},
  })

  stage('engine')
  const wasLoaded = frameLoaded
  const [{ closeEngineSessions, createDirectFrameApi }, { initInnertube, resetInnertubeState }] = await Promise.all([
    import('../src/frame/index'),
    import('../src/frame/innertube'),
  ])
  abortIfStale()
  frameLoaded = true
  if (wasLoaded) {
    initInnertube()
  }
  const api = createDirectFrameApi()
  stage('ready')
  return {
    api,
    signedIn: nextSignedIn,
    close: () => {
      egressPort?.close()
      egressPort = undefined
      remotePromise = undefined
      if (activeOwner !== owner) return
      activeOwner = undefined
      closeEngineSessions()
      resetInnertubeState()
      resetWatchPageState()
    },
  }
}
