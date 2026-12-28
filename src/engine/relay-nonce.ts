import type { TransportRequest, TransportResponse } from './protocol'

import { readAgain } from '../read-again'

/**
 * The request header that gives a relayed call an answer of its own.
 *
 * The FKN relay caches every request on its whole signature (method, url, every header, body), by
 * design, and is never told to skip anything. A call whose answer must be fresh therefore varies its
 * own request: a value nobody else sends is a cache key nobody else has. Only calls that reach the
 * relay carry it; the extension and the tunnel have no shared cache to vary.
 */
export const RELAY_NONCE_HEADER = 'x-fkn-nonce'

// the session bootstrap every boot sends, the playback reads whose streaming urls expire, and live chat polls that can repeat a continuation
// the bootstrap is measured (2026-10-04): it reaches the relay with no cookie and the browser's own user agent, so two fresh profiles on production got one cached `/sw.js_data` answer and one visitor id
const FRESH_PATHS = new Set([
  '/sw.js_data',
  '/youtubei/v1/config',
  '/youtubei/v1/player',
  '/youtubei/v1/reel/reel_watch_sequence',
  '/watch',
  '/youtubei/v1/get_panel',
  '/youtubei/v1/live_chat/get_live_chat',
  '/youtubei/v1/live_chat/get_live_chat_replay',
])

const YOUTUBE_HOST = /(^|\.)(youtube\.com|youtubei\.googleapis\.com)$/

/* a signed-out Home read goes out byte for byte the same each time as one visitor, while its answer follows what that
   visitor watched since: without an answer of its own, Home opened after two watches through the relay was still the
   relay's first, empty answer (measured 2026-11-10, 2 of 2). A list that YouTube makes for the videos on a page keeps
   its id all day, and its rows say which of them are live */
const decodeBodyText = (body: unknown): string | undefined => {
  if (typeof body === 'string') return body
  if (body instanceof ArrayBuffer) return new TextDecoder().decode(body)
  if (ArrayBuffer.isView(body)) return new TextDecoder().decode(body)
  return undefined
}

const isChangingRead = (pathname: string, body: unknown) => {
  const reel = pathname === '/youtubei/v1/reel/reel_item_watch'
  if ((!reel && pathname !== '/youtubei/v1/browse') || body == null) return false
  const text = decodeBodyText(body)
  if (!text) return false
  try {
    const request = JSON.parse(text) as { browseId?: unknown, inputType?: string }
    return reel ? request.inputType === 'REEL_WATCH_INPUT_TYPE_SEEDLESS' : /^(?:FEwhat_to_watch$|VLTLGG)/.test(String(request.browseId))
  } catch {
    return false
  }
}

/** Whether a call must get an answer of its own from the relay rather than one it already holds. Only signed-out calls reach the relay. */
export const needsFreshAnswer = (url: string, options: { method?: string, headers?: Record<string, string>, body?: unknown }) => {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  return YOUTUBE_HOST.test(parsed.hostname) && (FRESH_PATHS.has(parsed.pathname) || isChangingRead(parsed.pathname, options.body))
}

/** The headers a relayed call goes out with: the caller's own, plus a new nonce when its answer must be fresh. */
export const withRelayNonce = (url: string, options: TransportRequest) =>
  needsFreshAnswer(url, options)
    ? { ...options.headers, ...freshHeaders() }
    : options.headers

/** The header of a call that must not get the relay's stored answer, where YouTube refused that one: it is kept for an hour. */
export const freshHeaders = () => ({ [RELAY_NONCE_HEADER]: crypto.randomUUID() })

/**
 * Whether an answer is the relay's own refusal at its rate limit (`{"error":"rate limit exceeded"}`),
 * never an upstream 429 the relay passes on. The relay refuses before its cache and stores nothing,
 * so the refused call never reached the upstream.
 */
const isRelayRefusal = async (response: Response) => {
  if (response.status !== 429) return false
  try {
    return (JSON.parse(await response.clone().text()) as { error?: unknown }).error === 'rate limit exceeded'
  } catch {
    return false
  }
}

/**
 * The platform's relay call, over `@fkn/lib`'s `cloud.fetch`, which is passed in so the shape can be
 * tested without a broker. A relay refusal (`isRelayRefusal`) is sent again (`readAgain`).
 */
export const createRelayFetch = (
  fetchWithFkn: (url: string, init: RequestInit) => Promise<Response>,
  fromDevice?: (response: Response) => boolean,
) => async (url: string, options: TransportRequest): Promise<TransportResponse> => {
  const response = await readAgain(
    () => fetchWithFkn(url, {
      method: options.method,
      headers: withRelayNonce(url, options),
      body: options.body,
      credentials: 'omit',
      redirect: options.redirect,
    }),
    isRelayRefusal,
    () => console.warn(`yt-client: the relay is at its rate limit for ${new URL(url).pathname}, sending it again`),
  )
  return {
    fromDevice: fromDevice?.(response),
    status: response.status,
    statusText: response.statusText,
    headers: [...response.headers.entries()],
    body: response.body,
  }
}
