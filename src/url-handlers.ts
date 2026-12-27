import {
  canRegisterUrlHandler,
  getUrlHandlers,
  isExtensionExposed,
  onUrlHandlersChange,
  openOriginalUrlOnce,
  readExtensionHandshake,
  registerUrlHandler,
  supportsOperation,
  unregisterUrlHandler,
  type ExtensionHandshake,
  type OriginalUrlResult,
  type UrlHandlerHosts,
  type UrlHandlerRequest,
  type UrlHandlerResult,
  type UrlHandlerState,
} from '@fkn/lib/extension'
import { useCallback, useEffect, useRef, useState } from 'preact/hooks'

import { browserStorage, createKept, useKept } from './account/kept'
import { FTUBE_ORIGIN, isSandboxHostname } from './origins'

/** Exact YouTube hostnames offered for opt-in link handling. youtube.com and youtu.be only forward to these. */
export const YOUTUBE_LINK_HOSTS = ['www.youtube.com', 'm.youtube.com'] as const

export type YoutubeLinkHost = typeof YOUTUBE_LINK_HOSTS[number]

/** What Turn off takes back. FTube 0.0.87 asked for youtube.com as well. */
export const YOUTUBE_LINK_HOSTS_EVER = ['youtube.com', ...YOUTUBE_LINK_HOSTS] as const

/** Where approved YouTube links open. */
export const YOUTUBE_LINK_DESTINATION = FTUBE_ORIGIN

/** User-visible reason shown inside the extension's consent tab (<= 100 chars, no control or bidi characters). */
export const YOUTUBE_LINK_REASON = 'Open YouTube links in FTube'

export type YoutubeLinkSupport =
  | 'supported'
  | 'missing-extension'
  | 'outdated-extension'
  | 'not-top-level'
  | 'unsupported'

export type YoutubeLinkRow = {
  host: YoutubeLinkHost
  /** `old` where it still opens youtube.fkn.app, FTube's other address until December 2026: only its viewer can change that. */
  state: UrlHandlerState['state'] | 'old'
  decision?: UrlHandlerState['decision']
}

export type YoutubeLinkSummary = {
  status: UrlHandlerResult['status']
  rows: YoutubeLinkRow[]
  enabledHosts: YoutubeLinkHost[]
  oldHosts: YoutubeLinkHost[]
  missingHosts: YoutubeLinkHost[]
  enabledCount: number
  allEnabled: boolean
  someEnabled: boolean
  anyUnavailable: boolean
}

export type YoutubeLinkFeedback = {
  message: string
  action?: 'install' | 'open-web'
}

export type UrlHandlerEnvironment = {
  protocol: string
  hostname: string
  isTop: boolean
}

export type UrlHandlerApi = {
  canRegisterUrlHandler: () => boolean
  isExtensionExposed: () => boolean
  readExtensionHandshake: () => ExtensionHandshake
  supportsOperation: (op: string) => boolean
  getUrlHandlers: (input: UrlHandlerHosts) => Promise<UrlHandlerResult>
  registerUrlHandler: (input: UrlHandlerRequest) => Promise<UrlHandlerResult>
  unregisterUrlHandler: (input: UrlHandlerHosts) => Promise<UrlHandlerResult>
  onUrlHandlersChange: (listener: () => void) => () => void
  openOriginalUrlOnce: () => Promise<OriginalUrlResult>
}

export const defaultUrlHandlerApi: UrlHandlerApi = {
  canRegisterUrlHandler,
  isExtensionExposed,
  readExtensionHandshake,
  supportsOperation: op => supportsOperation(readExtensionHandshake(), op),
  getUrlHandlers,
  registerUrlHandler,
  unregisterUrlHandler,
  onUrlHandlersChange,
  openOriginalUrlOnce,
}

const EXPOSURE_EVENT = 'FKN_WEB_EXTENSION_MAIN_WORLD_CONTENT_SCRIPT_ENABLED_EVENT_KEY'

const currentEnvironment = (): UrlHandlerEnvironment => {
  if (typeof window === 'undefined' || typeof location === 'undefined') {
    return { protocol: '', hostname: '', isTop: false }
  }
  return {
    protocol: location.protocol,
    hostname: location.hostname,
    isTop: window === window.top,
  }
}

/** Classifies whether this document can manage YouTube URL handlers through the FKN extension. */
export const detectYoutubeLinkSupport = (
  env: UrlHandlerEnvironment = currentEnvironment(),
  api: UrlHandlerApi = defaultUrlHandlerApi,
): YoutubeLinkSupport => {
  if (api.canRegisterUrlHandler()) return 'supported'
  if (!env.isTop || env.protocol !== 'https:' || isSandboxHostname(env.hostname)) {
    return 'not-top-level'
  }
  if (!api.isExtensionExposed()) return 'missing-extension'
  const handshake = api.readExtensionHandshake()
  if (handshake.status === 'outdated' || (handshake.status === 'ok' && handshake.abi < 9)) {
    return 'outdated-extension'
  }
  return 'unsupported'
}

/** Summarizes an extension response across the exact YouTube host list without guessing on failures. */
export const summarizeYoutubeLinkState = (result: UrlHandlerResult): YoutubeLinkSummary => {
  const authoritative = result.status === 'ok'
    || result.status === 'granted'
    || result.status === 'partial'
    || result.status === 'denied'
  const fallbackState: UrlHandlerState['state'] = result.status === 'unsupported'
    ? 'off'
    : authoritative ? 'off' : 'unavailable'
  const byHost = new Map(result.hosts.map(item => [item.host, item]))
  const rows: YoutubeLinkRow[] = YOUTUBE_LINK_HOSTS.map((host) => {
    const match = byHost.get(host)
    if (!match) {
      return { host, state: fallbackState }
    }
    return {
      host,
      state: match.state === 'enabled' && match.destination !== YOUTUBE_LINK_DESTINATION ? 'old' : match.state,
      ...(match.decision ? { decision: match.decision } : {}),
    }
  })
  const enabledHosts = rows.filter(row => row.state === 'enabled').map(row => row.host)
  const enabledSet = new Set<YoutubeLinkHost>(enabledHosts)
  const missingHosts = YOUTUBE_LINK_HOSTS.filter(host => !enabledSet.has(host))
  const enabledCount = enabledHosts.length
  return {
    status: result.status,
    rows,
    enabledHosts,
    oldHosts: rows.filter(row => row.state === 'old').map(row => row.host),
    missingHosts,
    enabledCount,
    allEnabled: enabledCount === YOUTUBE_LINK_HOSTS.length,
    someEnabled: enabledCount > 0,
    anyUnavailable: rows.some(row => row.state === 'unavailable'),
  }
}

export const EMPTY_YOUTUBE_LINK_SUMMARY: YoutubeLinkSummary = summarizeYoutubeLinkState({
  status: 'unsupported',
  hosts: [],
})

/** Maps a `registerUrlHandler` or `unregisterUrlHandler` outcome to concise user-facing feedback. */
export const describeYoutubeLinkActionOutcome = (
  action: 'enable' | 'disable',
  result: UrlHandlerResult,
  support: YoutubeLinkSupport,
  targetHost?: string,
): YoutubeLinkFeedback => {
  const scope = targetHost ?? 'YouTube links'
  switch (result.status) {
    case 'granted':
      return { message: targetHost ? `Enabled for ${targetHost}.` : 'YouTube links now open in FTube.' }
    case 'ok':
      return { message: action === 'disable' ? (targetHost ? `Turned off for ${targetHost}.` : 'YouTube link handling turned off.') : '' }
    case 'partial':
      return { message: 'Enabled for the websites you selected.' }
    case 'denied':
      return { message: targetHost ? `${targetHost} was not enabled.` : 'No websites were enabled.' }
    case 'dismissed':
      return { message: 'No changes made.' }
    case 'changed':
      return { message: 'Link choices changed in another tab or the extension. Status refreshed.' }
    case 'gesture-required':
      return { message: 'Click the button again to confirm this change.' }
    case 'unverified':
      return { message: 'Could not verify FTube with the FKN directory right now. Try again later.' }
    case 'invalid':
      return { message: `Could not update ${scope}.` }
    case 'unavailable':
      return { message: 'The FKN extension did not answer. Try again.' }
    case 'unsupported':
      if (support === 'missing-extension') {
        return {
          message: 'Requires the FKN browser extension (0.1.67 or newer).',
          action: 'install',
        }
      }
      if (support === 'outdated-extension') {
        return {
          message: 'Update the FKN browser extension to 0.1.67 or newer to open YouTube links in FTube.',
        }
      }
      if (support === 'not-top-level') {
        return {
          message: 'Open FTube directly at ftube.fkn.app in a regular HTTPS tab to change browser link handling.',
          action: 'open-web',
        }
      }
      return {
        message: 'Link handling is unavailable in this window (private tabs cannot change browser link preferences).',
      }
  }
}

/** Maps an `openOriginalUrlOnce` result to status text (empty while the tab is replacing). */
export const describeOpenOriginalOutcome = (
  result: OriginalUrlResult,
  support: YoutubeLinkSupport,
): string => {
  switch (result.status) {
    case 'opening':
      return ''
    case 'no-original':
      return 'This tab was not opened from a redirected YouTube link.'
    case 'gesture-required':
      return 'Click Open original once again to return to YouTube.'
    case 'unavailable':
      return 'Could not reach the FKN extension. Try again.'
    case 'unsupported':
      if (support === 'outdated-extension') {
        return 'Update the FKN browser extension to 0.1.67 or newer to return to the original link.'
      }
      return 'Returning to the original link requires the FKN browser extension in a regular tab.'
  }
}

/** Reads current link handler states for the exact YouTube hostnames without prompting. */
export const readYoutubeLinkHandlers = (
  api: UrlHandlerApi = defaultUrlHandlerApi,
): Promise<UrlHandlerResult> => api.getUrlHandlers({ hosts: YOUTUBE_LINK_HOSTS })

/** Must be invoked synchronously from a user click handler before any `await`. */
export const requestYoutubeLinkHandlers = (
  hosts: readonly string[] = YOUTUBE_LINK_HOSTS,
  api: UrlHandlerApi = defaultUrlHandlerApi,
): Promise<UrlHandlerResult> => api.registerUrlHandler({
  hosts,
  destination: YOUTUBE_LINK_DESTINATION,
  reason: YOUTUBE_LINK_REASON,
})

/** Must be invoked synchronously from a user click handler before any `await`. */
export const removeYoutubeLinkHandlers = (
  hosts: readonly string[] = YOUTUBE_LINK_HOSTS,
  api: UrlHandlerApi = defaultUrlHandlerApi,
): Promise<UrlHandlerResult> => api.unregisterUrlHandler({ hosts })

/** Must be invoked synchronously from a user click handler before any `await`. */
export const returnToOriginalYoutubeUrl = (
  api: UrlHandlerApi = defaultUrlHandlerApi,
): Promise<OriginalUrlResult> => api.openOriginalUrlOnce()

/** Watches document-level extension exposure and handshake attributes for mid-session changes. */
export const subscribeExtensionCapability = (listener: () => void): (() => void) => {
  if (typeof document === 'undefined') return () => {}
  document.addEventListener(EXPOSURE_EVENT, listener)
  let observer: MutationObserver | undefined
  if (typeof MutationObserver === 'function' && document.documentElement) {
    observer = new MutationObserver(listener)
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-fkn-extension', 'data-fkn-extension-abi', 'data-fkn-extension-ops'],
    })
  }
  return () => {
    document.removeEventListener(EXPOSURE_EVENT, listener)
    observer?.disconnect()
  }
}

/** Reactive wrapper around `canRegisterUrlHandler()` for the current document. */
export const useCanRegisterUrlHandler = (): boolean => {
  const [supported, setSupported] = useState(() => defaultUrlHandlerApi.canRegisterUrlHandler())
  useEffect(() => {
    const sync = () => setSupported(defaultUrlHandlerApi.canRegisterUrlHandler())
    sync()
    return subscribeExtensionCapability(sync)
  }, [])
  return supported
}

// The extension reports paused websites as off. Retire the setup tip after a
// choice, keeping only this flag in the browser. The extension owns the choices.
const linkTip = createKept({
  keys: ['yt-client:link-tip-hidden'],
  read: ([hidden]) => ({ hidden: hidden === true }),
  write: ({ hidden }) => [hidden],
}, browserStorage(), globalThis.window)

const noteLinkChoice = (result: UrlHandlerResult) => {
  if (linkTip.get().hidden) return
  const chosen = result.status === 'granted' || result.status === 'partial' || result.status === 'denied'
    || (result.status === 'ok' && result.hosts.some(({ state }) => state === 'enabled' || state === 'denied' || state === 'revoked'))
  if (chosen) linkTip.save({ hidden: true })
}

/** Read choices from the extension and keep the header and Settings current when another tab changes them. */
export const useYoutubeLinks = () => {
  const supported = useCanRegisterUrlHandler()
  const { hidden } = useKept(linkTip, linkTip.get)
  const [summary, setSummary] = useState<YoutubeLinkSummary>(EMPTY_YOUTUBE_LINK_SUMMARY)
  const [loading, setLoading] = useState(() => supported)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<YoutubeLinkFeedback | undefined>()
  const revisionRef = useRef(0)

  const refresh = useCallback(async () => {
    const pending = ++revisionRef.current
    try {
      const result = await readYoutubeLinkHandlers()
      if (pending !== revisionRef.current) return
      noteLinkChoice(result)
      setSummary(summarizeYoutubeLinkState(result))
    } catch {
      if (pending !== revisionRef.current) return
      setSummary(summarizeYoutubeLinkState({ status: 'unavailable', hosts: [] }))
    } finally {
      if (pending === revisionRef.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!supported) {
      revisionRef.current++
      setSummary(EMPTY_YOUTUBE_LINK_SUMMARY)
      setLoading(false)
      return
    }
    setLoading(true)
    setFeedback(undefined)
    const unsubscribe = onUrlHandlersChange(() => {
      setFeedback(undefined)
      void refresh()
    })
    void refresh()
    return () => {
      unsubscribe()
      revisionRef.current++
    }
  }, [supported, refresh])

  const runAction = async (
    action: 'enable' | 'disable',
    hosts: readonly typeof YOUTUBE_LINK_HOSTS_EVER[number][],
    targetHost?: YoutubeLinkHost,
  ) => {
    if (busy) return
    const support = detectYoutubeLinkSupport()
    setBusy(true)
    setFeedback(undefined)
    try {
      // The extension needs the user activation from the original press.
      const result = await (action === 'enable' ? requestYoutubeLinkHandlers(hosts) : removeYoutubeLinkHandlers(hosts))
      noteLinkChoice(result)
      const next = describeYoutubeLinkActionOutcome(action, result, support, targetHost)
      setFeedback(next.message ? next : undefined)
      if (result.status !== 'dismissed' && supported) await refresh()
      return { ...next, status: result.status }
    } catch {
      const failure = { status: 'unavailable' as const, message: 'The FKN extension did not answer. Try again.' }
      setFeedback(failure)
      return failure
    } finally {
      setBusy(false)
    }
  }

  const offerLinks = supported && !hidden && summary.status === 'ok' && summary.rows.every(row => row.state === 'off')
  return { supported, summary, loading, busy, feedback, runAction, offerLinks }
}
