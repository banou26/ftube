import type { IncomingConnection, IncomingConnectionInfo } from '@fkn/lib/packages'
import type { EmbedApiCommands, EmbedApiInfo, EmbedErrorCode, EmbedLoadPlaylistArg, EmbedLoadVideoArg, EmbedPlayerState } from './embed-api'
import type { BuildEmbedUrlOptions } from './embed-params'

import { useEffect, useState } from 'preact/hooks'

import { FTUBE_PRIMARY_ORIGIN } from '../origins'
import { buildEmbedUrl, formatYoutubeQualityLabel, isEmbedPath } from './embed-params'

/** Protocol tag negotiated over `@fkn/lib/packages` when mounting FTube as an embedded player. */
export const FTUBE_EMBED_PROTOCOL = 'ftube-embed@1'

const MAX_PENDING_COMMANDS = 32
const MAX_PENDING_SESSIONS = 64
// Tag the IncomingConnectionInfo object passed to createPayload so the later handler correlates
// out-of-order or dropped osra handshakes accurately (spread copies own Symbol keys).
const SESSION_ID_TAG = Symbol('ftubeEmbedSessionId')

type TaggedConnectionInfo = {
  [SESSION_ID_TAG]?: number
}

/** Player configuration options accepted by `remote.open()` and `payload.initial`. */
export type FtubeEmbedOpenOptions = BuildEmbedUrlOptions

/** Optional host callbacks and initial video configuration passed to `@banou/ftube` on connect. */
export type FtubeEmbedHostPayload = {
  initial?: FtubeEmbedOpenOptions
  onReady?: () => void | Promise<void>
  onStateChange?: (state: EmbedPlayerState) => void | Promise<void>
  onError?: (code: EmbedErrorCode) => void | Promise<void>
  onInfo?: (info: Partial<EmbedApiInfo>) => void | Promise<void>
}

/** Remote player interface exposed by `@banou/ftube` to hosts mounting it with `@fkn/lib/packages`. */
export type FtubeEmbedRemote = EmbedApiCommands & {
  open: (options: FtubeEmbedOpenOptions) => void
  getInfo: () => EmbedApiInfo | null
}

/** Internal bridge connecting `EmbedPage` player state and commands to the active package connection. */
export type EmbedPackageBridge = {
  bindCommands: (commands: EmbedApiCommands, getInfo: () => EmbedApiInfo) => () => void
  notifyReady: () => void
  notifyStateChange: (state: EmbedPlayerState) => void
  notifyInfo: (patch?: Partial<EmbedApiInfo>) => void
  notifyRateChange: (rate: number) => void
  notifyQualityChange: (quality: number | 'auto') => void
  notifyError: (code: EmbedErrorCode) => void
  clearError: () => void
}

export type MountedEmbedRoute = {
  pathname: string
  search: string
  openId: number
}

export type MountedEmbedState = {
  active: boolean
  sessionId: number
  route?: MountedEmbedRoute
  bridge?: EmbedPackageBridge
}

type OnConnectFn = <T = unknown>(
  createPayload: (info: IncomingConnectionInfo) => unknown,
  handler?: (connection: IncomingConnection<T>) => void,
) => { unsubscribe: () => void }

type SessionLifecycle = {
  attachHost: (connection: IncomingConnection<FtubeEmbedHostPayload>) => void
  close: () => void
}

let nextSessionId = 0
let nextOpenId = 0
let started = false
let openHook: ((options: FtubeEmbedOpenOptions) => void) | undefined
let state: MountedEmbedState = { active: false, sessionId: 0 }
const listeners = new Set<(next: MountedEmbedState) => void>()
const sessions = new Map<number, SessionLifecycle>()
const pendingSessionIds: number[] = []

const publishState = (next: MountedEmbedState) => {
  state = next
  for (const listener of listeners) listener(state)
}

/**
 * Returns true when this document booted inside an FKN package sandbox (`*.sdbx.app`) framed by
 * another app (either directly or nested under `fkn.app/app/@owner/host`) rather than as FTube's own tab.
 */
export const isMountedPackageBoot = (
  win: { parent?: unknown, top?: unknown } | undefined = typeof window === 'undefined' ? undefined : window,
  loc: { pathname: string, hostname: string, origin?: string, ancestorOrigins?: ArrayLike<string> } | undefined = typeof location === 'undefined' ? undefined : location,
  doc: { referrer?: string } | undefined = typeof document === 'undefined' ? undefined : document,
): boolean => {
  if (!win || !loc || win.parent === win || isEmbedPath(loc.pathname)) return false
  const host = loc.hostname.toLowerCase()
  if (host !== 'sdbx.app' && !host.endsWith('.sdbx.app') && !host.endsWith('.sdbx.localhost')) return false
  if (win.parent !== win.top) return true
  const ancestorOrigin = loc.ancestorOrigins?.[0]?.trim()
  if (ancestorOrigin && ancestorOrigin !== 'null') {
    try {
      const ancestorHost = new URL(ancestorOrigin).hostname.toLowerCase()
      return Boolean(ancestorHost && ancestorHost !== 'fkn.app' && ancestorHost !== 'www.fkn.app')
    } catch {
      // Fall through to referrer check.
    }
  }
  const referrer = doc?.referrer?.trim()
  if (!referrer) return false
  try {
    const refUrl = new URL(referrer)
    const selfOrigin = loc.origin?.trim()
    if (selfOrigin && refUrl.origin === selfOrigin) return false
    const refHost = refUrl.hostname.toLowerCase()
    if (refHost === host) return false
    return Boolean(refHost && refHost !== 'fkn.app' && refHost !== 'www.fkn.app')
  } catch {
    return false
  }
}

/** Converts typed embed options into the internal `/embed/...` route pathname and query string. */
export const embedRouteFromOptions = (options: FtubeEmbedOpenOptions): { pathname: string, search: string } => {
  const built = buildEmbedUrl(FTUBE_PRIMARY_ORIGIN, {
    ...options,
    enableJsApi: options.enableJsApi ?? false,
  })
  const parsed = new URL(built)
  return {
    pathname: parsed.pathname,
    search: parsed.search.startsWith('?') ? parsed.search.slice(1) : parsed.search,
  }
}

/** Enters transparent standby mode for package mounts before a host connection opens a video. */
export const activateMountedEmbedStandby = () => {
  if (state.active) return
  publishState({
    active: true,
    sessionId: state.sessionId,
  })
}

/** Returns a snapshot of the active package-mounted embed session. */
export const getMountedEmbedState = (): MountedEmbedState => state

/** Subscribes a Preact component to package-mounted embed route and session changes. */
export const useMountedEmbedState = (): MountedEmbedState => {
  const [snapshot, setSnapshot] = useState(state)
  useEffect(() => {
    const listener = (next: MountedEmbedState) => setSnapshot(next)
    listeners.add(listener)
    setSnapshot(state)
    return () => {
      listeners.delete(listener)
    }
  }, [])
  return snapshot
}

/** Registers a host-boot hook invoked synchronously whenever a host opens playback parameters. */
export const setMountedEmbedOpenHook = (hook?: (options: FtubeEmbedOpenOptions) => void) => {
  openHook = hook
}

/** Resets module-level mounted-embed state cleanly between unit tests. */
export const resetMountedEmbedForTest = () => {
  for (const lifecycle of sessions.values()) lifecycle.close()
  sessions.clear()
  pendingSessionIds.length = 0
  nextSessionId = 0
  nextOpenId = 0
  started = false
  openHook = undefined
  publishState({ active: false, sessionId: 0 })
}

/** Registers `@fkn/lib/packages` connection handling for embedded hosts mounting `@banou/ftube`. */
export const createEmbedPackageController = (onConnectImpl: OnConnectFn) => {
  return onConnectImpl<FtubeEmbedHostPayload>(
    (info) => {
      if (info.protocol !== FTUBE_EMBED_PROTOCOL) {
        throw new Error(`Unsupported protocol ${String(info.protocol)}; expected ${FTUBE_EMBED_PROTOCOL}`)
      }
      if (state.sessionId > 0) sessions.get(state.sessionId)?.close()
      const sessionId = ++nextSessionId
      if (pendingSessionIds.length >= MAX_PENDING_SESSIONS) pendingSessionIds.shift()
      pendingSessionIds.push(sessionId)
      try {
        ;(info as IncomingConnectionInfo & TaggedConnectionInfo)[SESSION_ID_TAG] = sessionId
      } catch {
        // Ignore frozen connection info objects and fall back to FIFO matching.
      }
      let activeCommands: EmbedApiCommands | undefined
      let activeGetInfo: (() => EmbedApiInfo) | undefined
      const pendingCommands: Array<(commands: EmbedApiCommands) => void> = []
      let hostCallbacks: FtubeEmbedHostPayload | undefined
      let hostAttached = false
      let sessionClosed = false
      let openedOnConnection = false
      let readyEmittedForRoute = false
      let lastState: EmbedPlayerState | undefined
      let pendingError: EmbedErrorCode | undefined

      const isCurrentSession = () => !sessionClosed && state.sessionId === sessionId
      const safeHostCall = <Args extends unknown[]>(
        fn: ((...args: Args) => void | Promise<void>) | undefined,
        ...args: Args
      ) => {
        if (typeof fn !== 'function' || !isCurrentSession()) return
        try {
          void Promise.resolve(fn(...args)).catch(() => {})
        } catch {
          // Ignore synchronous callback errors after disconnect.
        }
      }

      const dispatchCommand = (run: (commands: EmbedApiCommands) => void) => {
        if (!isCurrentSession()) return
        if (activeCommands) {
          run(activeCommands)
          return
        }
        if (pendingCommands.length >= MAX_PENDING_COMMANDS) pendingCommands.shift()
        pendingCommands.push(run)
      }

      const open = (options: FtubeEmbedOpenOptions) => {
        if (!isCurrentSession()) return
        openedOnConnection = true
        activeCommands = undefined
        activeGetInfo = undefined
        pendingCommands.length = 0
        readyEmittedForRoute = false
        lastState = undefined
        pendingError = undefined
        const nextRoute = embedRouteFromOptions(options)
        publishState({
          active: true,
          sessionId,
          route: { ...nextRoute, openId: ++nextOpenId },
          bridge,
        })
        openHook?.(options)
      }

      const bridge: EmbedPackageBridge = {
        bindCommands: (commands, getInfo) => {
          if (!isCurrentSession()) return () => {}
          activeCommands = commands
          activeGetInfo = getInfo
          for (const queued of pendingCommands.splice(0)) queued(commands)
          return () => {
            if (activeCommands === commands) activeCommands = undefined
            if (activeGetInfo === getInfo) activeGetInfo = undefined
          }
        },
        notifyReady: () => {
          if (!isCurrentSession() || readyEmittedForRoute) return
          readyEmittedForRoute = true
          safeHostCall(hostCallbacks?.onReady)
        },
        notifyStateChange: (playerState) => {
          if (!isCurrentSession() || lastState === playerState) return
          lastState = playerState
          safeHostCall(hostCallbacks?.onStateChange, playerState)
          safeHostCall(hostCallbacks?.onInfo, activeGetInfo ? { ...activeGetInfo(), playerState } : { playerState })
        },
        notifyInfo: (patch) => {
          if (!isCurrentSession() || !activeGetInfo) return
          safeHostCall(hostCallbacks?.onInfo, patch ? { ...activeGetInfo(), ...patch } : activeGetInfo())
        },
        notifyRateChange: (rate) => {
          if (!isCurrentSession()) return
          safeHostCall(hostCallbacks?.onInfo, { playbackRate: rate })
        },
        notifyQualityChange: (quality) => {
          if (!isCurrentSession()) return
          safeHostCall(hostCallbacks?.onInfo, { playbackQuality: formatYoutubeQualityLabel(quality) })
        },
        notifyError: (code) => {
          if (!isCurrentSession()) return
          pendingError = code
          safeHostCall(hostCallbacks?.onError, code)
        },
        clearError: () => {
          pendingError = undefined
        },
      }

      const close = () => {
        if (sessionClosed) return
        const wasCurrent = isCurrentSession()
        sessionClosed = true
        sessions.delete(sessionId)
        try {
          activeCommands?.pauseVideo()
        } catch {
          // Ignore teardown errors if the video element already unmounted.
        }
        activeCommands = undefined
        activeGetInfo = undefined
        pendingCommands.length = 0
        hostCallbacks = undefined
        if (!wasCurrent) return
        publishState({
          active: true,
          sessionId,
          route: undefined,
          bridge: undefined,
        })
      }

      sessions.set(sessionId, {
        attachHost: (connection) => {
          if (!isCurrentSession() || hostAttached) return
          hostAttached = true
          hostCallbacks = connection.remote
          if (!openedOnConnection && hostCallbacks?.initial) {
            open(hostCallbacks.initial)
          }
          if (readyEmittedForRoute) safeHostCall(hostCallbacks?.onReady)
          if (pendingError !== undefined) safeHostCall(hostCallbacks?.onError, pendingError)
          void connection.closed.then(close, close)
        },
        close,
      })

      publishState({
        active: true,
        sessionId,
        route: undefined,
        bridge,
      })

      const remote: FtubeEmbedRemote = {
        open,
        playVideo: () => dispatchCommand(commands => commands.playVideo()),
        pauseVideo: () => dispatchCommand(commands => commands.pauseVideo()),
        stopVideo: () => dispatchCommand(commands => commands.stopVideo()),
        seekTo: (seconds: number, allowSeekAhead?: boolean) =>
          dispatchCommand(commands => commands.seekTo(seconds, allowSeekAhead)),
        mute: () => dispatchCommand(commands => commands.mute()),
        unMute: () => dispatchCommand(commands => commands.unMute()),
        setVolume: (volume: number) => dispatchCommand(commands => commands.setVolume(volume)),
        setPlaybackRate: (rate: number) => dispatchCommand(commands => commands.setPlaybackRate(rate)),
        setPlaybackQuality: (quality: 'auto' | number) =>
          dispatchCommand(commands => commands.setPlaybackQuality(quality)),
        setLoop: (loop: boolean) => dispatchCommand(commands => commands.setLoop(loop)),
        setShuffle: (shuffle: boolean) => dispatchCommand(commands => commands.setShuffle(shuffle)),
        nextVideo: () => dispatchCommand(commands => commands.nextVideo()),
        previousVideo: () => dispatchCommand(commands => commands.previousVideo()),
        playVideoAt: (index: number) => dispatchCommand(commands => commands.playVideoAt(index)),
        loadVideoById: (options: EmbedLoadVideoArg) => dispatchCommand(commands => commands.loadVideoById(options)),
        cueVideoById: (options: EmbedLoadVideoArg) => dispatchCommand(commands => commands.cueVideoById(options)),
        loadPlaylist: (options: EmbedLoadPlaylistArg) => dispatchCommand(commands => commands.loadPlaylist(options)),
        cuePlaylist: (options: EmbedLoadPlaylistArg) => dispatchCommand(commands => commands.cuePlaylist(options)),
        setOption: (moduleName: string, option: string, value: unknown) =>
          dispatchCommand(commands => commands.setOption(moduleName, option, value)),
        getInfo: () => (isCurrentSession() && activeGetInfo ? activeGetInfo() : null),
      }

      return remote
    },
    (connection) => {
      const tagged = (connection as IncomingConnection<FtubeEmbedHostPayload> & TaggedConnectionInfo)[SESSION_ID_TAG]
      let targetSessionId: number | undefined
      if (typeof tagged === 'number') {
        targetSessionId = tagged
        const idx = pendingSessionIds.indexOf(tagged)
        if (idx >= 0) pendingSessionIds.splice(idx, 1)
      } else {
        targetSessionId = pendingSessionIds.shift()
      }
      if (targetSessionId === undefined) return
      sessions.get(targetSessionId)?.attachHost(connection)
    },
  )
}

/** Lazily registers `@banou/ftube`'s `@fkn/lib/packages` host listener when framed by another app. */
export const startEmbedPackageHost = async () => {
  if (started || typeof window === 'undefined' || window.parent === window) return
  started = true
  try {
    const { packages } = await import('@fkn/lib')
    createEmbedPackageController(packages.onConnect)
  } catch (error) {
    started = false
    console.warn('[yt-client] could not start package embed host:', error)
  }
}
