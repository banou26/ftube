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

const stage = (value: string) => {
  if (typeof document !== 'undefined') document.documentElement.dataset.stage = value
}

let frameLoaded = false
let lastSignedIn: boolean | undefined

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
}: {
  platform: Platform
  agentHost: ReturnType<typeof startAgentHost>
  direct: boolean
}): Promise<LocalEngineHandle> => {
  stage('bootstrap')
  let egressPort: MessagePort | undefined
  let remotePromise: Promise<EgressApi> | undefined
  const getRemote = () => {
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
    const viaExtension = await platform.extFetch(url, options, signal)
    if (viaExtension) return viaExtension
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
  if (session.signedOut) clearSignedIn()
  realm.cookie = session.cookie
  realm.signedOut = false
  const nextSignedIn = realm.cookie !== undefined
  if (lastSignedIn !== undefined && lastSignedIn !== nextSignedIn) {
    await resetPoTokenSession()
  }
  lastSignedIn = nextSignedIn

  const directFetch = direct ? (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init) : undefined
  const catalogLane = createCatalogLane({
    extFetch: platform.extFetch,
    relayFetch: async (url, options) => (await getRemote()).fknFetch(url, options),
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
      closeEngineSessions()
      resetInnertubeState()
      resetWatchPageState()
    },
  }
}
