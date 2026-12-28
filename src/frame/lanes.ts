import type { DIRECT_STATES, PageRequest, PageResponse } from '../engine/agent-protocol'
import type { TransportRequest, TransportResponse } from '../engine/protocol'

import { withInterfaceLanguage, withLanguage } from '../engine/accept-language'
import { withRelayNonce } from '../engine/relay-nonce'
import { accountsListReportsSignOut } from '../engine/account-status'
import { forgetAuthUser, forgetChannel, normalizeAuthUser, readAuthUser, readChannel } from '../engine/signed-in'
import { answerFromDevice } from './realm'

/** The extension's fetch from the app realm: null when the extension is not exposed or cannot make the request. */
export type ExtEgressFetch = (url: string, options: TransportRequest, signal?: AbortSignal) => Promise<TransportResponse | null>

export type DirectReport = (typeof DIRECT_STATES)[number]

/** How long direct calls pause once the lane behind them answered in the place of one. */
export const DIRECT_SKIP_MS = 5 * 60_000
/**
 * After how long without an answer the lane behind is asked too: some networks drop what goes to YouTube without a word,
 * and no error ever comes.
 */
export const DIRECT_PATIENCE_MS = 4_000

let patience = DIRECT_PATIENCE_MS

/** For who waited that long before the engine was there: its first calls ask the lane behind at once. */
export const directWaitedInVain = () => { patience = 0 }

// the pause outlives the page, or the next one would wait as long again
const SKIP_UNTIL_KEY = 'yt-client:direct-skip-until'

/** Whether direct calls pause now, as YouTube left one from this browser without an answer. */
export const directPauses = (now = Date.now()) => {
  try {
    const until = Number(localStorage.getItem(SKIP_UNTIL_KEY))
    // a clock set back since then must not make it longer
    return now < until && until <= now + DIRECT_SKIP_MS
  } catch {
    return false
  }
}

const pauseDirect = (now: number) => {
  try {
    localStorage.setItem(SKIP_UNTIL_KEY, String(now + DIRECT_SKIP_MS))
  } catch {}
}

export type LaneRequest = { method: string, headers: Record<string, string>, body?: ArrayBuffer }

/** One way out for a request the engine makes, answering a standard Response. */
export type Lane = (url: string, request: LaneRequest, signal?: AbortSignal) => Promise<Response>

/**
 * - `direct`: the browser's own fetch, as a CORS simple request with no credentials. What is posted leaves from a frame
 *   that InnerTube answers (ask-frame.ts).
 * - `catalog`: the extension's fetch when it is exposed, else the FKN relay.
 * - `session`: the FKN page's own fetch, on its jar, which holds the YouTube session.
 * - `media`: the extension's fetch, else libcurl over WebVPN.
 */
export type LaneName = 'direct' | 'catalog' | 'session' | 'media'

const YOUTUBE_ORIGIN = 'https://www.youtube.com'
const YOUTUBE_HOST = /(^|\.)youtube\.com$/

/**
 * The lane a request takes. Signed out: InnerTube POSTs on www.youtube.com go direct where InnerTube answers them
 * (`answered`), and every other youtube.com url takes the catalog lane. Signed in: static player asset
 * GETs (`/s/player/*` and `/iframe_api`) and public search suggestions (`/complete/search`) still take the catalog
 * lane, and every other youtube.com url takes the session lane, since InnerTube's answers carry no
 * Access-Control-Allow-Credentials. Caption GETs go direct either way, their urls being signed and needing no cookie.
 * Anything else (googlevideo, the BotGuard interpreter, GenerateIT) is media.
 */
export const laneOf = (url: string, method: string, signedIn: boolean, answered = true): LaneName => {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return 'media'
  }
  if (parsed.protocol !== 'https:' || !YOUTUBE_HOST.test(parsed.hostname)) return 'media'
  if (parsed.hostname === 'suggestqueries-clients6.youtube.com' && method === 'GET' && parsed.pathname === '/complete/search') {
    return 'catalog'
  }
  if (parsed.hostname === 'www.youtube.com') {
    if (method === 'GET' && parsed.pathname === '/api/timedtext') return 'direct'
    if (method === 'GET' && (parsed.pathname.startsWith('/s/player/') || parsed.pathname === '/iframe_api')) return 'catalog'
    if (!signedIn && answered && method === 'POST' && parsed.pathname.startsWith('/youtubei/v1/')) return 'direct'
  }
  return signedIn ? 'session' : 'catalog'
}

const isInnertube = (url: string) => {
  try {
    return new URL(url).pathname.startsWith('/youtubei/v1/')
  } catch {
    return false
  }
}

const isMetadataUrl = (url: string) => {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' && YOUTUBE_HOST.test(parsed.hostname)
      && (parsed.pathname.startsWith('/youtubei/') || parsed.pathname === '/sw.js_data' || parsed.pathname === '/complete/search')
  } catch {
    return false
  }
}

/**
 * The one shape a direct call leaves in: a CORS simple request (a GET, or a POST with a text/plain body, and no other
 * request header) with no credentials, so the browser's own Google cookies never travel. Simple is required: Firefox
 * refuses youtubei.js's preflighted shape from youtube.fkn.app (measured 2026-11-02, Firefox 151, 4 of 4 contexts),
 * and InnerTube answers X-Origin from this origin with 400 "Origin doesn't match Host for XD3".
 */
export const simpleRequest = (method: 'GET' | 'POST', body: string | undefined, signal?: AbortSignal): RequestInit => ({
  method,
  ...(method === 'POST' && { headers: { 'content-type': 'text/plain;charset=UTF-8' }, body: body ?? '' }),
  credentials: 'omit',
  mode: 'cors',
  redirect: 'follow',
  signal,
})

/** The body with youtubei.js's `X-Goog-Visitor-Id` in its `context.client.visitorData` when it lacks one, since the
 * direct lane sends no header: InnerTube keeps a server-issued visitorData from the body alone (measured 2026-11-02,
 * search, next and browse). A body that already names one, or is not InnerTube JSON, is sent unchanged. */
export const withVisitorData = (body: string, visitorId: string | undefined) => {
  if (!visitorId) return body
  try {
    const payload = JSON.parse(body) as { context?: { client?: { visitorData?: string } } }
    const client = payload?.context?.client
    if (!client || typeof client !== 'object' || client.visitorData) return body
    client.visitorData = visitorId
    return JSON.stringify(payload)
  } catch {
    return body
  }
}

const NULL_BODY_STATUSES = [101, 204, 205, 304]

/** A lane's answer as a Response. A status that carries no body drops the one it came with. */
export const toResponse = ({ status, statusText, headers, body, fromDevice }: Omit<TransportResponse, 'body'> & { body: TransportResponse['body'] | ArrayBuffer }) => {
  if (NULL_BODY_STATUSES.includes(status)) {
    if (body instanceof ReadableStream) void body.cancel().catch(() => {})
    return new Response(null, { status, statusText, headers })
  }
  const response = new Response(body, { status, statusText, headers })
  if (fromDevice !== undefined) answerFromDevice.set(response, fromDevice)
  return response
}

const encoder = new TextEncoder()

const requestParts = async (input: RequestInfo | URL, init?: RequestInit) => {
  const request = input instanceof Request ? input : undefined
  const url = input instanceof Request ? input.url : input instanceof URL ? input.href : input
  const method = (init?.method ?? request?.method ?? 'GET').toUpperCase()
  const headers = Object.fromEntries(new Headers(init?.headers ?? request?.headers))
  const raw = init?.body ?? (request && method !== 'GET' && method !== 'HEAD' ? await request.clone().arrayBuffer() : undefined)
  const text = typeof raw === 'string' ? raw : undefined
  const body = raw == null ? undefined : text !== undefined ? encoder.encode(text).buffer as ArrayBuffer : await new Response(raw).arrayBuffer()
  return { url, method, headers, body, text, signal: init?.signal ?? request?.signal ?? undefined }
}

type YoutubeFetchOptions = {
  /** Whether this engine holds the session: the FKN page answered a SAPISID at boot. */
  signedIn: boolean
  /** The browser's own fetch, for the direct lane; undefined while `yt-client:step:direct` is off. */
  direct: ((url: string, init: RequestInit) => Promise<Response>) | undefined
  /** Whether InnerTube answers it here. */
  answered?: boolean
  catalog: Lane
  session: Lane
  media: Lane
  /** Hears the direct lane's state for InnerTube calls, once per change. */
  report: (value: DirectReport) => void
  now?: () => number
}

/**
 * The engine's fetch, for youtubei.js and every other read of the engine: each request takes the lane `laneOf` names.
 *
 * A direct answer is YouTube's own whatever its status. Only after a TypeError, or `DIRECT_PATIENCE_MS` without an answer,
 * is the lane behind it asked too (catalog signed out, session signed in), and the first answer counts. When that lane
 * gives it, with a 2xx, direct calls pause for `DIRECT_SKIP_MS`: an outage fails both, so it must not turn the direct lane
 * off. Only reads are asked twice, since every write needs a session and a signed-in InnerTube call never goes direct.
 */
export const createYoutubeFetch = ({ signedIn, direct, answered = true, catalog, session, media, report: hear, now = Date.now }: YoutubeFetchOptions) => {
  let reported: DirectReport | undefined
  const report = (value: DirectReport) => {
    if (value === reported) return
    reported = value
    hear(value)
  }
  const behind = signedIn ? session : catalog
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const { url, method, headers, body, text, signal } = await requestParts(input, init)
    const request = { method, headers, body }
    const lane = laneOf(url, method, signedIn, answered)
    if (lane === 'media') return media(url, request, signal)
    if (lane === 'catalog') {
      if (isInnertube(url) && !(direct && answered)) report('off')
      return catalog(url, request, signal)
    }
    if (lane === 'session') {
      if (isInnertube(url)) report('off')
      return session(url, request, signal)
    }
    if (!direct || (method === 'POST' && text === undefined)) {
      if (isInnertube(url) && !direct) report('off')
      return behind(url, request, signal)
    }
    if (directPauses(now())) return behind(url, request, signal)
    const asked = direct(url, method === 'POST'
      ? simpleRequest('POST', withVisitorData(text!, headers['x-goog-visitor-id']), signal)
      : simpleRequest('GET', undefined, signal))
    const late = new Promise<undefined>((resolve) => { setTimeout(resolve, patience) })
    const answer = await Promise.race([asked, late]).catch((error: unknown) => {
      if (signal?.aborted || (error as { name?: unknown } | null)?.name !== 'TypeError') throw error
      return undefined
    })
    if (answer) {
      if (isInnertube(url)) report('on')
      return answer
    }
    let instead = false
    const other = behind(url, request, signal).then((response) => {
      instead = true
      return response
    })
    const first = await Promise.any([asked, other]).catch(() => other)
    patience = DIRECT_PATIENCE_MS
    if (instead && first.ok) {
      pauseDirect(now())
      report('skipped')
      console.warn('[yt-client] YouTube did not answer a direct request and the lane behind it did, so direct requests pause for 5 minutes')
    }
    return first
  }
}

/**
 * The catalog lane: the extension's fetch when it is exposed and can make the request, else the FKN relay, whose
 * nonce the platform adds (relay-nonce.ts). The referer, and on a write the origin, are www.youtube.com's, as
 * its own pages send them: InnerTube answers a POST with no Origin with a 403. YouTube metadata endpoints request
 * English so interface copy and dates match FTube's English controls, while watch-page reads still send the browser's
 * languages (accept-language.ts) so YouTube's caption recommendations match viewer preferences.
 */
export const createCatalogLane = ({ extFetch, relayFetch }: {
  extFetch: ExtEgressFetch
  relayFetch: (url: string, options: TransportRequest) => Promise<TransportResponse>
}): Lane => async (url, { method, headers, body }, signal) => {
  const isRead = method === 'GET' || method === 'HEAD'
  const baseHeaders = isRead
    ? { ...headers }
    : { ...headers, referer: `${YOUTUBE_ORIGIN}/`, origin: YOUTUBE_ORIGIN }
  const options: TransportRequest = {
    method,
    headers: isMetadataUrl(url) ? withInterfaceLanguage(baseHeaders) : withLanguage(baseHeaders),
    body: body ?? null,
    redirect: 'follow',
  }
  const response = await extFetch(url, options, signal) ?? await relayFetch(url, options)
  if (signal?.aborted) {
    void response.body?.cancel().catch(() => {})
    throw signal.reason
  }
  return toResponse(response)
}

const ACCOUNTS_LIST = 'https://www.youtube.com/youtubei/v1/account/accounts_list'
const PLAYBACK_STATS_PATH = '/api/stats/playback'
const STATS_HOSTS = new Set(['s.youtube.com', 'www.youtube.com'])

type PageFetch = (url: string, request: PageRequest, signal?: AbortSignal) => Promise<PageResponse>

// the playback registration on www.youtube.com, as youtubei.js sends it: s.youtube.com is another origin to the FKN
// page, which a credentialed POST with its own header could reach only past a preflight
const sessionTarget = (url: string) => {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return url
  }
  if (!STATS_HOSTS.has(parsed.hostname) || parsed.pathname !== PLAYBACK_STATS_PATH) return url
  parsed.hostname = 'www.youtube.com'
  return parsed.href
}

// the calls the channel acts on: InnerTube and the playback registration
const asChannel = (target: string) => target.startsWith('https://www.youtube.com/youtubei/')
  || target.startsWith(`https://www.youtube.com${PLAYBACK_STATS_PATH}`)

type AccountToken = {
  pageIdToken?: { pageId?: string }
  accountSigninToken?: { signinUrl?: string }
}

type AccountRow = {
  isSelected?: boolean
  serviceEndpoint?: { selectActiveIdentityEndpoint?: { supportedTokens?: AccountToken[] } }
}

const accountRows = (value: unknown): AccountRow[] => {
  if (Array.isArray(value)) return value.flatMap(accountRows)
  if (!value || typeof value !== 'object') return []
  return Object.entries(value).flatMap(([key, child]) => key === 'accountItem' ? [child as AccountRow] : accountRows(child))
}

const parseAuthUserToken = (signinUrl?: string): { known: boolean, authUser?: string } => {
  if (!signinUrl) return { known: false }
  try {
    const value = new URL(signinUrl, YOUTUBE_ORIGIN).searchParams.get('authuser')
    if (!value || !/^\d+$/.test(value)) return { known: false }
    const parsed = Number(value)
    if (!Number.isSafeInteger(parsed)) return { known: false }
    return { known: true, authUser: parsed > 0 ? String(parsed) : undefined }
  } catch {
    return { known: false }
  }
}

const rowAuthUser = (row: AccountRow): { known: boolean, authUser?: string } => {
  const signinUrl = row.serviceEndpoint?.selectActiveIdentityEndpoint?.supportedTokens?.find(
    (token) => typeof token.accountSigninToken?.signinUrl === 'string',
  )?.accountSigninToken?.signinUrl
  return parseAuthUserToken(signinUrl)
}

const rowPageId = (row: AccountRow): string | undefined =>
  row.serviceEndpoint?.selectActiveIdentityEndpoint?.supportedTokens?.find((token) => token.pageIdToken?.pageId)?.pageIdToken?.pageId

const hasHeader = (headers: Record<string, string>, name: string): boolean => {
  const target = name.toLowerCase()
  return Object.keys(headers).some((key) => key.toLowerCase() === target)
}

const withHeader = (headers: Record<string, string>, name: string, value?: string): Record<string, string> => {
  const target = name.toLowerCase()
  const next: Record<string, string> = {}
  for (const [key, entry] of Object.entries(headers)) {
    if (key.toLowerCase() !== target) next[key] = entry
  }
  if (value !== undefined) next[target] = value
  return next
}

const buildSessionHeaders = (
  baseHeaders: Record<string, string>,
  onChannel: boolean,
  sentAuthUser: string | undefined,
  sentPageId: string | undefined,
  resetStaleAuthUser: boolean,
) => {
  let headers = baseHeaders
  if (sentAuthUser) {
    headers = withHeader(headers, 'x-goog-authuser', sentAuthUser)
  } else if (resetStaleAuthUser && onChannel && hasHeader(headers, 'x-goog-authuser')) {
    headers = withHeader(headers, 'x-goog-authuser', '0')
  }
  if (sentPageId) {
    headers = withHeader(headers, 'x-goog-pageid', sentPageId)
  }
  return headers
}

// an unknown id is answered as the account's own channel with no error (measured 2026-11-06)
const selectionMismatch = (text: string, sentPageId?: string, sentAuthUser?: string): { dropPageId: boolean, dropAuthUser: boolean } => {
  let rows: AccountRow[]
  try {
    rows = accountRows(JSON.parse(text))
  } catch {
    return { dropPageId: false, dropAuthUser: false }
  }
  if (rows.length === 0) return { dropPageId: false, dropAuthUser: false }
  const selected = rows.find((row) => row.isSelected)
  if (!selected) return { dropPageId: sentPageId !== undefined, dropAuthUser: sentAuthUser !== undefined }
  if (sentAuthUser) {
    const selectedAccount = rowAuthUser(selected)
    if (selectedAccount.known && selectedAccount.authUser !== sentAuthUser) {
      return { dropPageId: sentPageId !== undefined, dropAuthUser: true }
    }
  }
  const pageMatches = sentPageId === undefined || rowPageId(selected) === sentPageId
  return { dropPageId: !pageMatches, dropAuthUser: false }
}

/**
 * The session lane: the FKN page's own fetch on its jar, with the playback registration sent to www.youtube.com. An
 * accounts_list answer that says `loggedOut` means the jar's session has ended, which `onSignedOut` hears.
 *
 * With `pageId` and/or `authUser`, the engine acts as that channel and Google multi-login session: every InnerTube call
 * and playback registration carries `X-Goog-AuthUser` (when non-default) and `X-Goog-PageId` (for brand channels). It
 * sends each header only while localStorage still names it, so a sign-out or a switch in another tab stops it at once.
 * `accounts_list` keeps both honest: a selection mismatch drops stale ids, and a `loggedOut` answer drops the page ID
 * first and retries, then drops a non-zero `authUser` and retries as `'0'` before declaring the whole jar signed out.
 */
export const createSessionLane = (
  fetchThroughPage: PageFetch,
  onSignedOut: () => void,
  pageId?: string,
  authUser?: string,
  options?: { relayNonce?: boolean },
): Lane => {
  const relayNonce = Boolean(options?.relayNonce)
  const initialAuthUser = normalizeAuthUser(authUser)
  let channel = pageId
  let account = initialAuthUser
  const dropChannel = (sent: string) => {
    channel = undefined
    forgetChannel(sent)
  }
  const dropAccount = (sent: string) => {
    account = undefined
    forgetAuthUser(sent)
  }
  const read = async (url: string, request: PageRequest, signal?: AbortSignal) => {
    const answer = await fetchThroughPage(url, request, signal)
    // An error document can describe a signed-out page without answering the
    // account query. Only a successful reply or an explicit 401 is authoritative.
    const accountAnswer = url.startsWith(ACCOUNTS_LIST)
      && (answer.status === 401 || (answer.status >= 200 && answer.status < 300))
    return { answer, text: accountAnswer ? new TextDecoder().decode(answer.body) : undefined }
  }
  const formatOutbound = (target: string, request: LaneRequest, headers: Record<string, string>) => {
    const finalHeaders = relayNonce
      ? withRelayNonce(target, { method: request.method, headers, body: request.body ?? null })
      : headers
    return finalHeaders === request.headers ? request : { ...request, headers: finalHeaders }
  }

  const isLoggedOutAnswer = (answer: PageResponse, text: string) => answer.status === 401 || accountsListReportsSignOut(text)

  return async (url, request, signal) => {
    const target = sessionTarget(url)
    const onChannel = asChannel(target)
    const sentPageId = channel !== undefined && readChannel() === channel && onChannel ? channel : undefined
    const sentAuthUser = account !== undefined && readAuthUser() === account && onChannel ? account : undefined
    const baseHeaders = isMetadataUrl(target) ? withInterfaceLanguage(request.headers) : request.headers
    const resetStaleAuthUser = initialAuthUser !== undefined
    const outboundHeaders = buildSessionHeaders(baseHeaders, onChannel, sentAuthUser, sentPageId, resetStaleAuthUser)
    let { answer, text } = await read(target, formatOutbound(target, request, outboundHeaders), signal)
    if (text !== undefined) {
      let activeAuthUser = sentAuthUser
      let activePageId = sentPageId
      if (isLoggedOutAnswer(answer, text) && activePageId) {
        dropChannel(activePageId)
        activePageId = undefined
        const retryHeaders = buildSessionHeaders(baseHeaders, onChannel, activeAuthUser, undefined, resetStaleAuthUser)
        ;({ answer, text } = await read(target, formatOutbound(target, request, retryHeaders), signal))
      }
      if (text !== undefined && isLoggedOutAnswer(answer, text) && activeAuthUser) {
        dropAccount(activeAuthUser)
        activeAuthUser = undefined
        const retryHeaders = buildSessionHeaders(baseHeaders, onChannel, undefined, undefined, resetStaleAuthUser)
        ;({ answer, text } = await read(target, formatOutbound(target, request, retryHeaders), signal))
      }
      if (text !== undefined && isLoggedOutAnswer(answer, text)) {
        onSignedOut()
      } else if (text !== undefined && (activePageId || activeAuthUser)) {
        const mismatch = selectionMismatch(text, activePageId, activeAuthUser)
        if (mismatch.dropAuthUser && activeAuthUser) dropAccount(activeAuthUser)
        if (mismatch.dropPageId && activePageId) dropChannel(activePageId)
      }
    }
    return toResponse(answer)
  }
}
