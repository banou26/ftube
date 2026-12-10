import type { LiveActivity, LiveActivityAnswer, LiveActivityState, PublishingRefusal } from '@banou/social'
import type { LiveActivitySocialClient } from './live-activity-bridge'
import type { LiveActivitySettings } from './live-activity-settings'

import { FTUBE_PRIMARY_ORIGIN, FTUBE_SHARE_ORIGIN, isSandboxHostname } from '../origins'
import { getSettings, subscribeSettings } from '../settings'
import { loadLiveActivitySocial } from './live-activity-bridge'
import { DEFAULT_LIVE_ACTIVITY_SETTINGS, sameLiveActivitySettings } from './live-activity-settings'

/** FTube's Discord Developer Portal application ID used for Social Rich Presence cards. */
export const FTUBE_DISCORD_APPLICATION_ID = '1580328900880367688'

/** Canonical FTube origin used in clickable Discord Rich Presence links and asset metadata. */
export const FTUBE_CANONICAL_ORIGIN = FTUBE_SHARE_ORIGIN

/** TTL passed to `@banou/social` so stale presences expire automatically if a tab crashes. */
export const LIVE_ACTIVITY_TTL_MS = 90_000

/** Two-minute TTL sent while paused so an idle paused tab expires without a background heartbeat. */
export const PAUSED_ACTIVITY_TTL_MS = 120_000

/** Interval at which active playback refreshes its Social presence before `LIVE_ACTIVITY_TTL_MS` elapses. */
export const LIVE_ACTIVITY_HEARTBEAT_MS = 45_000

/** Social app home URL where users configure their profile and grant permissions. */
export const SOCIAL_SITE_URL = 'https://social.fkn.app/'

/** Social inbox URL where pending live activity permission requests are approved. */
export const SOCIAL_INBOX_URL = 'https://social.fkn.app/inbox'

/** Social integrations URL where Discord Rich Presence linking is configured. */
export const SOCIAL_INTEGRATIONS_URL = 'https://social.fkn.app/account/integrations'

const HEARTBEAT_REFRESH_FLOOR_MS = LIVE_ACTIVITY_HEARTBEAT_MS - 1_000
const TIMESTAMP_DRIFT_TOLERANCE_MS = 2_000
const MAX_LIVE_TEXT = 128
const MAX_LIVE_URL = 512
const MAX_LIVE_FIELD_URL = 256
const MAX_LIVE_LINK = 300
const PAUSED_SUFFIX = ' (Paused)'

const isLiveControlCode = (code: number) =>
  code <= 0x1f
  || (code >= 0x7f && code <= 0x9f)
  || (code >= 0x202a && code <= 0x202e)
  || (code >= 0x2066 && code <= 0x2069)

const isWhitespaceControl = (code: number) =>
  code === 0x09 || code === 0x0a || code === 0x0b || code === 0x0c || code === 0x0d || code === 0x85

/**
 * Normalizes arbitrary metadata into a single NFC line accepted by `@banou/social`: strips lone UTF-16
 * surrogates, control characters, and bidi overrides, collapses whitespace, and clamps to `maxCodePoints`.
 */
export const sanitizeLiveLine = (raw: string | null | undefined, maxCodePoints = MAX_LIVE_TEXT): string | undefined => {
  if (typeof raw !== 'string' || maxCodePoints <= 0) return undefined
  let cleaned = ''
  for (let i = 0; i < raw.length; i += 1) {
    const unit = raw.charCodeAt(i)
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = raw.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        cleaned += raw[i]! + raw[i + 1]!
        i += 1
      }
      continue
    }
    if (unit >= 0xdc00 && unit <= 0xdfff) continue
    if (isLiveControlCode(unit)) {
      if (isWhitespaceControl(unit)) cleaned += ' '
      continue
    }
    cleaned += raw[i]!
  }
  const normalized = cleaned.replace(/\s+/g, ' ').trim().normalize('NFC')
  if (!normalized) return undefined
  let out = ''
  let count = 0
  for (const char of normalized) {
    const code = char.codePointAt(0)
    if (code === undefined || isLiveControlCode(code)) continue
    out += char
    count += 1
    if (count >= maxCodePoints) break
  }
  const final = out.trim()
  return final || undefined
}

/** Validates and canonicalizes an `https:` URL within `maxLength` characters. */
export const safeHttpsUrl = (raw: string | null | undefined, maxLength = MAX_LIVE_URL): string | undefined => {
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.normalize('NFC').trim()
  if (!trimmed) return undefined
  const candidate = trimmed.startsWith('//') ? `https:${trimmed}` : trimmed
  try {
    const parsed = new URL(candidate)
    return parsed.protocol === 'https:' && parsed.href.length <= maxLength ? parsed.href : undefined
  } catch {
    return undefined
  }
}

/**
 * Resolves the origin used for Social `LiveActivity.link` so `https:` first-party origins (`ftube.fkn.app`
 * and `youtube.fkn.app`) match their runtime origin per Social's `linkFits` check, while sandbox `*.sdbx.app`
 * and non-HTTPS local origins attach `https://youtube.fkn.app`.
 */
export const liveActivityLinkOrigin = (runtimeOrigin: string | undefined): string | undefined => {
  if (!runtimeOrigin) return FTUBE_SHARE_ORIGIN
  try {
    const parsed = new URL(runtimeOrigin)
    if (parsed.protocol !== 'https:' || isSandboxHostname(parsed.hostname)) return FTUBE_SHARE_ORIGIN
    if (parsed.origin === FTUBE_SHARE_ORIGIN) return FTUBE_SHARE_ORIGIN
    if (parsed.origin === FTUBE_PRIMARY_ORIGIN) return FTUBE_PRIMARY_ORIGIN
    return undefined
  } catch {
    return undefined
  }
}

/**
 * Whether `LiveActivity.link` passes Social's origin check from `runtimeOrigin`: first-party
 * `ftube.fkn.app` and `youtube.fkn.app`, sandbox `*.sdbx.app` apps, and non-HTTPS local origins attach `link`.
 */
export const canAttachCanonicalLink = (runtimeOrigin: string | undefined): boolean =>
  liveActivityLinkOrigin(runtimeOrigin) !== undefined

/** Static metadata describing the currently playing video or Short. */
export type WatchLiveActivityMetadata = {
  videoId: string
  title?: string
  channelName?: string
  channelId?: string
  channelAvatar?: string
  poster?: string
  isShort?: boolean
  isLive?: boolean
}

/** Input needed to construct a Social `LiveActivity` payload for active or paused playback. */
export type WatchLiveActivityInput = WatchLiveActivityMetadata & {
  currentTime?: number
  duration?: number
  liveStartedAt?: number
  paused?: boolean
}

/** Whether playback metadata passes the viewer's Rich Presence content-type toggles. */
export const shouldShareLiveActivity = (
  meta: Pick<WatchLiveActivityMetadata, 'isShort' | 'isLive'>,
  options: Pick<LiveActivitySettings, 'videos' | 'shorts' | 'livestreams'> = DEFAULT_LIVE_ACTIVITY_SETTINGS,
): boolean => {
  if (meta.isLive) return options.livestreams
  if (meta.isShort) return options.shorts
  return options.videos
}

/** Builds a validated `@banou/social` `LiveActivity` payload honoring Rich Presence settings, or undefined if hidden/incomplete. */
export const buildWatchLiveActivity = (
  input: WatchLiveActivityInput,
  now = Date.now(),
  runtimeOrigin?: string,
  options: LiveActivitySettings = DEFAULT_LIVE_ACTIVITY_SETTINGS,
): LiveActivity | undefined => {
  if (!shouldShareLiveActivity(input, options)) return undefined
  const isPaused = Boolean(input.paused)
  if (isPaused && !options.showWhilePaused) return undefined

  const videoId = typeof input.videoId === 'string' ? input.videoId.trim() : ''
  const title = sanitizeLiveLine(input.title, MAX_LIVE_TEXT)
  if (!videoId || !title) return undefined

  const path = input.isShort
    ? `/shorts/${encodeURIComponent(videoId)}`
    : `/watch?v=${encodeURIComponent(videoId)}`
  const watchUrl = safeHttpsUrl(`${FTUBE_CANONICAL_ORIGIN}${path}`, MAX_LIVE_FIELD_URL)
  if (!watchUrl) return undefined

  const channelNameLine = options.showChannel ? sanitizeLiveLine(input.channelName, MAX_LIVE_TEXT) : undefined
  const detail = isPaused
    ? (channelNameLine
        ? `${sanitizeLiveLine(input.channelName, MAX_LIVE_TEXT - PAUSED_SUFFIX.length) ?? ''}${PAUSED_SUFFIX}`.trim()
        : 'Paused')
    : channelNameLine
  const rawChannelId = typeof input.channelId === 'string' ? input.channelId.trim() : ''
  const channelUrl = channelNameLine && options.showButtons && rawChannelId
    ? safeHttpsUrl(`${FTUBE_CANONICAL_ORIGIN}/channel/${encodeURIComponent(rawChannelId)}`, MAX_LIVE_FIELD_URL)
    : undefined

  const image = options.showThumbnail
    ? (
        safeHttpsUrl(input.poster, MAX_LIVE_URL)
        ?? safeHttpsUrl(`https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg`, MAX_LIVE_URL)
      )
    : undefined
  const imageText = image ? (input.isLive ? 'Live on FTube' : input.isShort ? 'FTube Short' : title) : undefined
  const imageUrl = image && options.showButtons ? watchUrl : undefined

  const smallImage = channelNameLine ? safeHttpsUrl(input.channelAvatar, MAX_LIVE_URL) : undefined
  const smallImageText = smallImage ? channelNameLine : undefined
  const smallImageUrl = smallImage ? channelUrl : undefined

  let timestamps: LiveActivity['timestamps']
  if (!isPaused && options.showTimestamps) {
    if (input.isLive) {
      const start = typeof input.liveStartedAt === 'number' && Number.isSafeInteger(input.liveStartedAt) && input.liveStartedAt >= 0
        ? input.liveStartedAt
        : Math.max(0, Math.round(now))
      timestamps = { start }
    } else if (typeof input.duration === 'number' && Number.isFinite(input.duration) && input.duration > 0) {
      const rawTime = typeof input.currentTime === 'number' && Number.isFinite(input.currentTime) ? input.currentTime : 0
      const clampedTime = Math.min(input.duration, Math.max(0, rawTime))
      const start = Math.max(0, Math.round(now - clampedTime * 1000))
      const end = Math.max(start, Math.round(start + input.duration * 1000))
      timestamps = { start, end }
    }
  }

  const linkOrigin = options.showButtons ? liveActivityLinkOrigin(runtimeOrigin) : undefined
  const link = linkOrigin ? safeHttpsUrl(`${linkOrigin}${path}`, MAX_LIVE_LINK) : undefined
  const statusDisplay = options.statusDisplay === 'state' && !channelNameLine ? 'details' : options.statusDisplay

  return {
    kind: 'watching',
    name: 'FTube',
    statusDisplay,
    title,
    ...(detail ? { detail } : {}),
    ...(options.showButtons ? { detailsUrl: watchUrl } : {}),
    ...(detail && channelUrl ? { stateUrl: channelUrl } : {}),
    ...(image ? { image, imageText, ...(imageUrl ? { imageUrl } : {}) } : {}),
    ...(smallImage ? { smallImage, smallImageText, ...(smallImageUrl ? { smallImageUrl } : {}) } : {}),
    ...(timestamps ? { timestamps } : {}),
    ...(link ? { link } : {}),
    ...(options.showButtons ? { buttons: [{ label: 'Watch on FTube', url: watchUrl }] } : {}),
    ttlMs: isPaused ? PAUSED_ACTIVITY_TTL_MS : LIVE_ACTIVITY_TTL_MS,
    discord: { applicationId: FTUBE_DISCORD_APPLICATION_ID },
  }
}

/** Minimal playback surface read from `<video>` elements to synchronize live activity. */
export type LiveActivityPlaybackTarget = {
  readonly paused: boolean
  readonly ended: boolean
  readonly currentTime: number
  readonly duration: number
}

/** Handle returned when a player claims ownership of FTube's live activity slot. */
export type LiveActivityBindingHandle = {
  update: (metadata: WatchLiveActivityMetadata) => void
  sync: (force?: boolean) => void
  unbind: () => void
}

/** Snapshot exposed to Privacy Settings UI subscribers. */
export type LiveActivityStatusSnapshot = {
  status: LiveActivityState | null
  busy: boolean
}

/** Settings slice read by the live activity controller. */
export type WatchLiveActivitySettings = {
  shareLiveActivity: boolean
  liveActivity?: LiveActivitySettings
}

/** Injectable dependencies for testing `createWatchLiveActivityController` without a browser shell. */
export type WatchLiveActivityDeps = {
  loadSocial?: () => Promise<LiveActivitySocialClient>
  getSettings?: () => WatchLiveActivitySettings
  subscribeSettings?: (listener: (settings: WatchLiveActivitySettings) => void) => () => void
  now?: () => number
  setInterval?: (fn: () => void, ms: number) => ReturnType<typeof setInterval>
  clearInterval?: (id: ReturnType<typeof setInterval>) => void
  getRuntimeOrigin?: () => string | undefined
  addFocusListeners?: (onResume: () => void) => () => void
}

type SentSnapshot = {
  owner: symbol
  activity: LiveActivity
  sentAt: number
}

const sameButtons = (a: LiveActivity['buttons'], b: LiveActivity['buttons']): boolean => {
  if (!a && !b) return true
  if (!a || !b || a.length !== b.length) return false
  return a.every((item, index) => item.label === b[index]?.label && item.url === b[index]?.url)
}

const sameStaticFields = (a: LiveActivity, b: LiveActivity): boolean =>
  a.kind === b.kind
  && a.title === b.title
  && a.detail === b.detail
  && a.name === b.name
  && a.url === b.url
  && a.detailsUrl === b.detailsUrl
  && a.stateUrl === b.stateUrl
  && a.statusDisplay === b.statusDisplay
  && a.image === b.image
  && a.imageText === b.imageText
  && a.imageUrl === b.imageUrl
  && a.smallImage === b.smallImage
  && a.smallImageText === b.smallImageText
  && a.smallImageUrl === b.smallImageUrl
  && a.link === b.link
  && a.ttlMs === b.ttlMs
  && a.discord?.applicationId === b.discord?.applicationId
  && sameButtons(a.buttons, b.buttons)

const sameTimestampsWithinDrift = (
  a: LiveActivity['timestamps'],
  b: LiveActivity['timestamps'],
): boolean => {
  if (!a && !b) return true
  if (!a || !b) return false
  if ((a.start === undefined) !== (b.start === undefined)) return false
  if ((a.end === undefined) !== (b.end === undefined)) return false
  if (a.start !== undefined && b.start !== undefined && Math.abs(a.start - b.start) > TIMESTAMP_DRIFT_TOLERANCE_MS) {
    return false
  }
  if (a.end !== undefined && b.end !== undefined && Math.abs(a.end - b.end) > TIMESTAMP_DRIFT_TOLERANCE_MS) {
    return false
  }
  return true
}

const defaultFocusListeners = (onResume: () => void): (() => void) => {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {}
  const onFocus = () => onResume()
  const onVisible = () => {
    if (document.visibilityState === 'visible') onResume()
  }
  window.addEventListener('focus', onFocus)
  document.addEventListener('visibilitychange', onVisible)
  return () => {
    window.removeEventListener('focus', onFocus)
    document.removeEventListener('visibilitychange', onVisible)
  }
}

const defaultRuntimeOrigin = (): string | undefined =>
  typeof window !== 'undefined' && typeof window.location?.origin === 'string' && window.location.origin !== 'null'
    ? window.location.origin
    : undefined

const refusalStateFromReason = (reason: Exclude<LiveActivityAnswer & { ok: false }, { reason: 'invalid' }>['reason']): LiveActivityState => {
  if (reason === 'not-allowed') return { state: 'off' }
  return { state: reason as PublishingRefusal }
}

/** Creates an isolated Watch Live Activity controller coordinating player playback, heartbeats, and Social grants. */
export const createWatchLiveActivityController = (deps: WatchLiveActivityDeps = {}) => {
  const loadSocialFn = deps.loadSocial ?? loadLiveActivitySocial
  const readSettings = deps.getSettings ?? getSettings
  const onSettingsChange = deps.subscribeSettings ?? subscribeSettings
  const nowFn = deps.now ?? (() => Date.now())
  const setIntervalFn = deps.setInterval ?? ((fn, ms) => globalThis.setInterval(fn, ms))
  const clearIntervalFn = deps.clearInterval ?? ((id) => globalThis.clearInterval(id))
  const runtimeOriginFn = deps.getRuntimeOrigin ?? defaultRuntimeOrigin
  const attachFocusFn = deps.addFocusListeners ?? defaultFocusListeners

  let status: LiveActivityState | null = null
  let busy = false
  const listeners = new Set<(snapshot: LiveActivityStatusSnapshot) => void>()

  let activeSession: {
    owner: symbol
    target: LiveActivityPlaybackTarget
    meta: WatchLiveActivityMetadata
    liveAnchor?: { videoId: string, startedAt: number }
  } | null = null

  let socialClient: LiveActivitySocialClient | undefined
  let socialLoadPromise: Promise<LiveActivitySocialClient> | undefined
  let published = false
  let inFlightSet = false
  let syncEpoch = 0
  let lastSent: SentSnapshot | null = null
  let blockedUntilRetry = false
  let heartbeatTimer: ReturnType<typeof setInterval> | undefined
  let rpcChain: Promise<void> = Promise.resolve()
  let lastEnabledSetting: boolean | undefined
  let lastOptionsSetting: LiveActivitySettings = DEFAULT_LIVE_ACTIVITY_SETTINGS
  let unsubSettings: (() => void) | undefined
  let unsubFocus: (() => void) | undefined
  let destroyed = false

  const emitStatus = () => {
    const snapshot: LiveActivityStatusSnapshot = { status, busy }
    for (const listener of Array.from(listeners)) listener(snapshot)
  }

  const setSnapshot = (nextStatus: LiveActivityState | null, nextBusy: boolean) => {
    status = nextStatus
    busy = nextBusy
    emitStatus()
  }

  const ensureSocial = async (): Promise<LiveActivitySocialClient> => {
    if (socialClient) return socialClient
    socialLoadPromise ??= loadSocialFn().then((client) => {
      socialClient = client
      return client
    }).catch((error: unknown) => {
      socialLoadPromise = undefined
      throw error
    })
    return socialLoadPromise
  }

  const stopHeartbeat = () => {
    if (heartbeatTimer === undefined) return
    clearIntervalFn(heartbeatTimer)
    heartbeatTimer = undefined
  }

  const computeDesired = (atMs: number) => {
    const settings = readSettings()
    const options = settings.liveActivity ?? DEFAULT_LIVE_ACTIVITY_SETTINGS
    if (destroyed || !settings.shareLiveActivity || blockedUntilRetry || !activeSession) return null
    if (activeSession.target.ended) return null
    const isPaused = activeSession.target.paused
    if (isPaused && !options.showWhilePaused) return null
    if (!shouldShareLiveActivity(activeSession.meta, options)) return null
    if (activeSession.meta.isLive) {
      if (activeSession.liveAnchor?.videoId !== activeSession.meta.videoId) {
        activeSession.liveAnchor = {
          videoId: activeSession.meta.videoId,
          startedAt: Math.max(0, Math.round(atMs)),
        }
      }
    } else {
      activeSession.liveAnchor = undefined
    }
    const activity = buildWatchLiveActivity(
      {
        ...activeSession.meta,
        currentTime: activeSession.target.currentTime,
        duration: activeSession.target.duration,
        liveStartedAt: activeSession.meta.isLive ? activeSession.liveAnchor?.startedAt : undefined,
        paused: isPaused,
      },
      atMs,
      runtimeOriginFn(),
      options,
    )
    if (!activity) return null
    return { owner: activeSession.owner, activity, paused: isPaused }
  }

  const ensureHeartbeat = () => {
    if (heartbeatTimer !== undefined) return
    heartbeatTimer = setIntervalFn(() => {
      scheduleSync(true)
    }, LIVE_ACTIVITY_HEARTBEAT_MS)
    if (typeof heartbeatTimer === 'object' && heartbeatTimer !== null && 'unref' in heartbeatTimer) {
      ;(heartbeatTimer as { unref?: () => void }).unref?.()
    }
  }

  const enqueueRpc = (task: () => Promise<void>) => {
    rpcChain = rpcChain.then(task, task)
    return rpcChain
  }

  const clearPublishedActivity = async () => {
    stopHeartbeat()
    if (!published) return
    published = false
    lastSent = null
    try {
      const client = await ensureSocial()
      await client.clearActivity()
    } catch {
      // Transient broker failure leaves Social to expire the stale entry via ttlMs.
    }
  }

  const scheduleSync = (force = false) => {
    if (destroyed) return
    const enabled = Boolean(readSettings().shareLiveActivity)
    if (!enabled) {
      stopHeartbeat()
      if (published) void enqueueRpc(() => clearPublishedActivity())
      return
    }
    const desiredNow = computeDesired(nowFn())
    if (!desiredNow) {
      stopHeartbeat()
      if (published) void enqueueRpc(() => clearPublishedActivity())
      return
    }
    // Paused presences rely on PAUSED_ACTIVITY_TTL_MS instead of an active heartbeat so idle tabs expire cleanly.
    if (desiredNow.paused) stopHeartbeat()
    else ensureHeartbeat()
    void enqueueRpc(async () => {
      const startEpoch = syncEpoch
      const desiredBeforeLoad = computeDesired(nowFn())
      if (!desiredBeforeLoad) {
        await clearPublishedActivity()
        return
      }
      let client: LiveActivitySocialClient
      try {
        client = await ensureSocial()
      } catch {
        if (startEpoch !== syncEpoch) return
        blockedUntilRetry = true
        stopHeartbeat()
        setSnapshot({ state: 'unavailable' }, busy)
        return
      }
      if (destroyed || startEpoch !== syncEpoch) return
      const atMs = nowFn()
      const desired = computeDesired(atMs)
      if (!desired) {
        await clearPublishedActivity()
        return
      }
      const shouldSkip = !force
        && lastSent !== null
        && lastSent.owner === desired.owner
        && atMs - lastSent.sentAt < HEARTBEAT_REFRESH_FLOOR_MS
        && sameStaticFields(lastSent.activity, desired.activity)
        && sameTimestampsWithinDrift(lastSent.activity.timestamps, desired.activity.timestamps)
      if (shouldSkip) return

      try {
        inFlightSet = true
        const answer = await client.setActivity(desired.activity)
        if (destroyed || startEpoch !== syncEpoch) return
        if (answer.ok) {
          published = true
          lastSent = { owner: desired.owner, activity: desired.activity, sentAt: nowFn() }
          blockedUntilRetry = false
          if (!computeDesired(nowFn())) {
            await clearPublishedActivity()
            return
          }
          if (status?.state !== 'allowed') setSnapshot({ state: 'allowed' }, busy)
          return
        }
        published = false
        lastSent = null
        if (answer.reason === 'invalid') {
          stopHeartbeat()
          return
        }
        blockedUntilRetry = true
        stopHeartbeat()
        if (answer.reason === 'not-allowed') {
          if (status?.state === 'asked') return
          try {
            const current = await client.liveActivity()
            if (startEpoch === syncEpoch) setSnapshot(current, busy)
          } catch {
            if (startEpoch === syncEpoch) setSnapshot({ state: 'off' }, busy)
          }
          return
        }
        setSnapshot(refusalStateFromReason(answer.reason), busy)
      } catch {
        if (destroyed || startEpoch !== syncEpoch) return
        published = false
        lastSent = null
        blockedUntilRetry = true
        stopHeartbeat()
        setSnapshot({ state: 'unavailable' }, busy)
      } finally {
        inFlightSet = false
      }
    })
  }

  const handleFocusResume = () => {
    const settings = readSettings()
    if (destroyed || !settings.shareLiveActivity) return
    const needsGrantCheck = blockedUntilRetry || (status !== null && status.state !== 'allowed')
    if (!needsGrantCheck) {
      const options = settings.liveActivity ?? DEFAULT_LIVE_ACTIVITY_SETTINGS
      if (
        activeSession
        && !activeSession.target.ended
        && (!activeSession.target.paused || options.showWhilePaused)
      ) {
        scheduleSync(false)
      }
      return
    }
    void enqueueRpc(async () => {
      try {
        const client = await ensureSocial()
        const nextStatus = await client.liveActivity()
        setSnapshot(nextStatus, busy)
        if (nextStatus.state === 'allowed') {
          blockedUntilRetry = false
          scheduleSync(true)
        }
      } catch {
        // Keep paused until next focus or explicit check.
      }
    })
  }

  const ensureSubscriptions = () => {
    if (destroyed) return
    if (!unsubSettings) {
      const initial = readSettings()
      lastEnabledSetting = Boolean(initial.shareLiveActivity)
      lastOptionsSetting = initial.liveActivity ?? DEFAULT_LIVE_ACTIVITY_SETTINGS
      unsubSettings = onSettingsChange((next) => {
        const nextEnabled = Boolean(next.shareLiveActivity)
        const nextOptions = next.liveActivity ?? DEFAULT_LIVE_ACTIVITY_SETTINGS
        const enabledChanged = nextEnabled !== lastEnabledSetting
        const optionsChanged = !sameLiveActivitySettings(nextOptions, lastOptionsSetting)
        if (!enabledChanged && !optionsChanged) return
        lastEnabledSetting = nextEnabled
        lastOptionsSetting = nextOptions
        if (enabledChanged) {
          blockedUntilRetry = false
          if (!nextEnabled) {
            stopHeartbeat()
            if (published) void enqueueRpc(() => clearPublishedActivity())
            return
          }
          if (!busy) scheduleSync(true)
          return
        }
        if (nextEnabled && !busy) scheduleSync(true)
      })
    }
    if (!unsubFocus) {
      unsubFocus = attachFocusFn(handleFocusResume)
    }
  }

  const bind = (
    target: LiveActivityPlaybackTarget,
    initialMeta: WatchLiveActivityMetadata,
  ): LiveActivityBindingHandle => {
    ensureSubscriptions()
    const owner = Symbol('live-activity')
    activeSession = { owner, target, meta: initialMeta }
    scheduleSync(false)
    return {
      update: (nextMeta: WatchLiveActivityMetadata) => {
        if (destroyed || activeSession?.owner !== owner) return
        if (activeSession.meta.videoId !== nextMeta.videoId) activeSession.liveAnchor = undefined
        activeSession.meta = nextMeta
        scheduleSync(false)
      },
      sync: (force = false) => {
        if (destroyed || activeSession?.owner !== owner) return
        scheduleSync(force)
      },
      unbind: () => {
        if (activeSession?.owner !== owner) return
        activeSession = null
        stopHeartbeat()
        if (published) void enqueueRpc(() => clearPublishedActivity())
      },
    }
  }

  const runStatusCall = async (call: (client: LiveActivitySocialClient) => Promise<LiveActivityState>): Promise<LiveActivityState> => {
    ensureSubscriptions()
    setSnapshot(status, true)
    let resolved = { state: 'unavailable' } as LiveActivityState
    await enqueueRpc(async () => {
      try {
        const client = await ensureSocial()
        resolved = await call(client)
      } catch {
        resolved = { state: 'unavailable' }
      }
    })
    setSnapshot(resolved, false)
    blockedUntilRetry = resolved.state !== 'allowed'
    if (blockedUntilRetry) {
      stopHeartbeat()
    } else {
      scheduleSync(true)
    }
    return resolved
  }

  const refreshStatus = (): Promise<LiveActivityState> =>
    runStatusCall((client) => client.liveActivity())

  const requestAccess = (): Promise<LiveActivityState> => {
    blockedUntilRetry = false
    return runStatusCall((client) => client.allowLiveActivity())
  }

  const disconnect = async (): Promise<LiveActivityState> => {
    ensureSubscriptions()
    syncEpoch += 1
    stopHeartbeat()
    blockedUntilRetry = true
    published = false
    lastSent = null
    setSnapshot(status, true)
    let resolved = { state: 'unavailable' } as LiveActivityState
    await enqueueRpc(async () => {
      try {
        const client = await ensureSocial()
        resolved = await client.stopLiveActivity()
      } catch {
        resolved = { state: 'unavailable' }
      }
    })
    blockedUntilRetry = true
    published = false
    lastSent = null
    setSnapshot(resolved, false)
    return resolved
  }

  const clearOnPageHide = () => {
    syncEpoch += 1
    stopHeartbeat()
    const shouldClear = published || inFlightSet
    published = false
    lastSent = null
    if (!shouldClear || !socialClient) return
    void socialClient.clearActivity().catch(() => {})
  }

  const bindVideo = (
    video: HTMLVideoElement,
    initialMeta: WatchLiveActivityMetadata,
  ): LiveActivityBindingHandle => {
    const target: LiveActivityPlaybackTarget = {
      get paused () { return video.paused },
      get ended () { return video.ended },
      get currentTime () { return video.currentTime },
      get duration () { return video.duration },
    }
    const handle = bind(target, initialMeta)
    let lastTime = Number.isFinite(video.currentTime) ? video.currentTime : 0
    const onPlaybackEvent = () => {
      lastTime = Number.isFinite(video.currentTime) ? video.currentTime : lastTime
      handle.sync()
    }
    const onTimeUpdate = () => {
      const current = video.currentTime
      if (!Number.isFinite(current)) return
      const wrapped = lastTime - current > TIMESTAMP_DRIFT_TOLERANCE_MS / 1000
      lastTime = current
      if (wrapped) handle.sync()
    }
    const onPageHide = () => clearOnPageHide()
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) handle.sync()
    }
    const events = ['play', 'playing', 'pause', 'ended', 'seeked', 'ratechange', 'durationchange', 'loadedmetadata'] as const
    for (const event of events) video.addEventListener(event, onPlaybackEvent)
    video.addEventListener('timeupdate', onTimeUpdate)
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', onPageHide)
      window.addEventListener('pageshow', onPageShow)
    }
    return {
      update: handle.update,
      sync: handle.sync,
      unbind: () => {
        for (const event of events) video.removeEventListener(event, onPlaybackEvent)
        video.removeEventListener('timeupdate', onTimeUpdate)
        if (typeof window !== 'undefined') {
          window.removeEventListener('pagehide', onPageHide)
          window.removeEventListener('pageshow', onPageShow)
        }
        handle.unbind()
      },
    }
  }

  const getStatus = (): LiveActivityStatusSnapshot => ({ status, busy })

  const subscribeStatus = (listener: (snapshot: LiveActivityStatusSnapshot) => void): (() => void) => {
    ensureSubscriptions()
    listeners.add(listener)
    listener(getStatus())
    return () => {
      listeners.delete(listener)
    }
  }

  const destroy = () => {
    destroyed = true
    stopHeartbeat()
    activeSession = null
    published = false
    lastSent = null
    unsubSettings?.()
    unsubSettings = undefined
    unsubFocus?.()
    unsubFocus = undefined
    listeners.clear()
  }

  return {
    bind,
    bindVideo,
    refreshStatus,
    requestAccess,
    disconnect,
    clearOnPageHide,
    getStatus,
    subscribeStatus,
    destroy,
  }
}

/** Singleton controller coordinating FTube playback with `@banou/social` live activity. */
export const watchLiveActivity = createWatchLiveActivityController()
