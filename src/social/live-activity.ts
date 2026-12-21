import type { Access, LiveActivity } from '@banou/social'
import type { PartyState, PartyStore } from '../party'
import type { LiveActivitySocial } from './live-activity-bridge'
import type { LiveActivitySettings } from './live-activity-settings'

import { FTUBE_SHARE_ORIGIN, partyOrigin } from '../origins'
import { party as defaultParty, partyLink } from '../party'
import { getSettings, subscribeSettings } from '../settings'
import { loadLiveActivitySocial } from './live-activity-bridge'
import { DEFAULT_LIVE_ACTIVITY_SETTINGS, sameLiveActivitySettings } from './live-activity-settings'

/** FTube's Discord Developer Portal application ID used for Social Rich Presence cards. */
export const FTUBE_DISCORD_APPLICATION_ID = '1580328900880367688'

/** Canonical FTube origin used in clickable Discord Rich Presence links. */
export const FTUBE_CANONICAL_ORIGIN = FTUBE_SHARE_ORIGIN

/** Social app home URL where users configure their profile. */
export const SOCIAL_SITE_URL = 'https://social.fkn.app/'

/**
 * How long a pause shows, as Social shows one. A session sets nothing once it is over: the library sets a session's
 * last activity again each time Social tells that live activity is allowed, which would show a pause that ended for as
 * long again.
 */
export const PAUSED_FOR_MS = 120_000

// how far back, in seconds, `timeupdate` may find playback before it reads as a loop rather than a frame's jitter
const WRAP_SECONDS = 2

/** Broadcast indicator state surfaced to the player UI while Social allows and shows live activity. */
export type LiveActivityBroadcastState = {
  active: boolean
  paused: boolean
  watchTogether: boolean
}

/** Shared inactive state used before playback starts, while Social disallows activity, and after teardown. */
export const INACTIVE_LIVE_ACTIVITY_STATE: LiveActivityBroadcastState = {
  active: false,
  paused: false,
  watchTogether: false,
}

/** Accessible label and tooltip describing the current Discord Rich Presence broadcast state. */
export const liveActivityBroadcastLabel = (state: LiveActivityBroadcastState): string => {
  if (!state.active) return ''
  const base = state.watchTogether
    ? 'Sharing activity and Watch together on Discord'
    : 'Sharing activity on Discord'
  return state.paused ? `${base} (Paused)` : base
}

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
  /** seconds into the video */
  currentTime?: number
  /** seconds */
  duration?: number
  playbackRate?: number
  /** when FTube started showing this live stream, in milliseconds since the epoch */
  liveStartedAt?: number
  paused?: boolean
  /** Watch together invite link replacing the media link when valid https. */
  partyUrl?: string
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

// Social drops a picture or link that is not https, so non-https values fall back or are omitted.
const httpsOf = (raw: string | undefined): string | undefined => {
  const url = raw?.trim()
  if (!url) return undefined
  const full = url.startsWith('//') ? `https:${url}` : url
  return full.startsWith('https://') ? full : undefined
}

const resolvePartyShareOrigin = (): string => {
  if (typeof window === 'undefined') return FTUBE_CANONICAL_ORIGIN
  const origin = partyOrigin(window.location)
  return origin.startsWith('https://') ? origin : FTUBE_CANONICAL_ORIGIN
}

const mediaPathOf = (meta: Pick<WatchLiveActivityMetadata, 'videoId' | 'isShort'>): string =>
  meta.isShort
    ? `/shorts/${encodeURIComponent(meta.videoId.trim())}`
    : `/watch?v=${encodeURIComponent(meta.videoId.trim())}`

const finite = (value: number | undefined): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined

const playbackOf = (input: WatchLiveActivityInput, now: number, timed: boolean): LiveActivity['playback'] => {
  const paused = input.paused ? { paused: 'Paused' } : {}
  // with the progress kept out, a pause still says so, at a position of 0, from which Social shows no time
  if (!timed) return input.paused ? { position: 0, ...paused } : undefined
  if (input.isLive) {
    const startedAt = finite(input.liveStartedAt) ?? now
    return { position: Math.max(0, (now - startedAt) / 1000), ...paused }
  }
  const duration = finite(input.duration)
  const known = duration !== undefined && duration > 0 ? duration : undefined
  const position = Math.min(known ?? Infinity, Math.max(0, finite(input.currentTime) ?? 0))
  const rate = finite(input.playbackRate)
  return {
    position,
    ...(known ? { duration: known } : {}),
    ...(rate !== undefined && rate > 0 ? { rate } : {}),
    ...paused,
  }
}

/** Builds a `@banou/social` `LiveActivity` payload honoring Rich Presence settings, or undefined if hidden or untitled. */
export const buildWatchLiveActivity = (
  input: WatchLiveActivityInput,
  now = Date.now(),
  options: LiveActivitySettings = DEFAULT_LIVE_ACTIVITY_SETTINGS,
): LiveActivity | undefined => {
  if (!shouldShareLiveActivity(input, options)) return undefined
  if (input.paused && !options.showWhilePaused) return undefined

  const videoId = input.videoId.trim()
  const title = input.title?.trim()
  if (!videoId || !title) return undefined

  const watchUrl = `${FTUBE_CANONICAL_ORIGIN}${mediaPathOf({ videoId, isShort: input.isShort })}`
  const safePartyUrl = httpsOf(input.partyUrl)
  const primaryUrl = safePartyUrl ?? watchUrl
  const sharePrimaryLink = options.showButtons || Boolean(safePartyUrl)
  const buttonLabel = safePartyUrl ? 'Join Watch together' : 'Watch on FTube'

  const detail = options.showChannel ? input.channelName?.trim() || undefined : undefined
  const channelId = input.channelId?.trim()
  const channelUrl = detail && options.showButtons && channelId
    ? `${FTUBE_CANONICAL_ORIGIN}/channel/${encodeURIComponent(channelId)}`
    : undefined

  const image = options.showThumbnail
    ? httpsOf(input.poster) ?? `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg`
    : undefined
  const imageText = input.isLive ? 'Live on FTube' : input.isShort ? 'FTube Short' : title

  const icon = detail ? httpsOf(input.channelAvatar) : undefined
  const playback = playbackOf(input, now, options.showTimestamps)
  const show = options.statusDisplay === 'detail' && !detail ? 'title' : options.statusDisplay

  return {
    kind: 'watching',
    title,
    ...(sharePrimaryLink ? { titleLink: primaryUrl } : {}),
    ...(detail ? { detail, ...(channelUrl ? { detailLink: channelUrl } : {}) } : {}),
    ...(image ? { image, imageText, ...(sharePrimaryLink ? { imageLink: primaryUrl } : {}) } : {}),
    ...(icon ? { icon, iconText: detail, ...(channelUrl ? { iconLink: channelUrl } : {}) } : {}),
    ...(sharePrimaryLink ? { link: primaryUrl, buttons: [{ label: buttonLabel, url: primaryUrl }] } : {}),
    ...(playback ? { playback } : {}),
    discord: { applicationId: FTUBE_DISCORD_APPLICATION_ID, name: 'FTube', show },
  }
}

/** Minimal playback surface read from `<video>` elements to synchronize live activity. */
export type LiveActivityPlaybackTarget = {
  readonly paused: boolean
  readonly ended: boolean
  readonly currentTime: number
  readonly duration: number
  readonly playbackRate: number
}

/** Optional callbacks supplied when binding a player to live activity. */
export type LiveActivityBindingOptions = {
  onStateChange?: (state: LiveActivityBroadcastState) => void
}

/** Handle returned when a player binds its playback to live activity. */
export type LiveActivityBindingHandle = {
  update: (metadata: WatchLiveActivityMetadata) => void
  /** Sets the activity from the player as it is now, as each of its events does. */
  sync: () => void
  getState: () => LiveActivityBroadcastState
  unbind: () => void
}

/** Settings slice read by the live activity controller. */
export type WatchLiveActivitySettings = {
  shareLiveActivity: boolean
  liveActivity?: LiveActivitySettings
}

/** Injectable dependencies for testing `createWatchLiveActivityController` without a browser shell. */
export type WatchLiveActivityDeps = {
  loadSocial?: () => Promise<Pick<LiveActivitySocial, 'activity'> & Partial<Pick<LiveActivitySocial, 'onAccess'>>>
  getSettings?: () => WatchLiveActivitySettings
  subscribeSettings?: (listener: (settings: WatchLiveActivitySettings) => void) => () => void
  party?: Pick<PartyStore, 'getState' | 'subscribe' | 'create' | 'setLocation'>
  partyBaseUrl?: () => string
  now?: () => number
}

const sameBroadcastState = (a: LiveActivityBroadcastState, b: LiveActivityBroadcastState): boolean =>
  a.active === b.active && a.paused === b.paused && a.watchTogether === b.watchTogether

/**
 * Creates the controller binding FTube's players to Social's live activity. Each bound player is one session of its
 * own (`social.activity()`), made the first time it has something to show, never installing Social, and ended at
 * `unbind`. It shows nothing before the player first plays, nor while Share what I'm watching is off, its kind of
 * video is kept out, or the video ended, as Social does not end by itself an activity with no playback. Otherwise it
 * sets the activity at each player event, whether Social allows live activity or not (except while waiting for the
 * initial access check under `autoWatchTogether`), as the session shows it once Social does; a pause, with Keep
 * showing while paused on, is set once, and shows until the next play or for PAUSED_FOR_MS. It subscribes to
 * `onAccess` (never calling `access()`) to drive the player's broadcasting icon and gate `autoWatchTogether`.
 */
export const createWatchLiveActivityController = (deps: WatchLiveActivityDeps = {}) => {
  const loadSocial = deps.loadSocial ?? loadLiveActivitySocial
  const readSettings = deps.getSettings ?? getSettings
  const onSettingsChange = deps.subscribeSettings ?? subscribeSettings
  const partyStore = deps.party ?? defaultParty
  const partyBaseUrl = deps.partyBaseUrl ?? resolvePartyShareOrigin
  const now = deps.now ?? (() => Date.now())

  const bind = (
    target: LiveActivityPlaybackTarget,
    initialMeta: WatchLiveActivityMetadata,
    bindingOptions: LiveActivityBindingOptions = {},
  ): LiveActivityBindingHandle => {
    let meta = initialMeta
    let disposed = false
    let played = false
    let loading = false
    let live: ReturnType<LiveActivitySocial['activity']> | undefined
    let unsubscribeAccess: (() => void) | undefined
    let accessKnown = false
    let socialAllowed = false
    let unsubscribeParty: (() => void) | undefined
    let prevPartyStatus: PartyState['status'] | undefined
    let partyOptedOutForVideo: string | undefined
    let lastPartyUrl: string | undefined
    // the pause the player is in has been shown, which it is only once
    let pauseShown = false
    let pauseExpired = false
    let pauseDeadline: number | undefined
    let optionsChangedWhilePaused = false
    let pause: ReturnType<typeof setTimeout> | undefined
    let liveAnchor: { videoId: string, startedAt: number } | undefined
    let publishing = false
    let broadcastState: LiveActivityBroadcastState = INACTIVE_LIVE_ACTIVITY_STATE

    const emitBroadcastState = (next?: LiveActivityBroadcastState) => {
      const candidate = next ?? (publishing && socialAllowed
        ? { active: true, paused: target.paused, watchTogether: Boolean(lastPartyUrl) }
        : INACTIVE_LIVE_ACTIVITY_STATE)
      if (sameBroadcastState(broadcastState, candidate)) return
      broadcastState = candidate
      bindingOptions.onStateChange?.(candidate)
    }

    const syncPartySubscription = (wanted: boolean) => {
      if (!wanted) {
        if (unsubscribeParty) {
          unsubscribeParty()
          unsubscribeParty = undefined
        }
        prevPartyStatus = undefined
        return
      }
      if (unsubscribeParty) return
      prevPartyStatus = partyStore.getState().status
      unsubscribeParty = partyStore.subscribe((next) => {
        if (disposed) return
        const prev = prevPartyStatus
        prevPartyStatus = next.status
        if ((prev === 'active' || prev === 'joining') && (next.status === 'ended' || next.status === 'failed' || next.status === 'idle')) {
          partyOptedOutForVideo = meta.videoId
        } else if (next.status === 'active') {
          partyOptedOutForVideo = undefined
        }
        show()
      })
    }

    const hide = () => {
      clearTimeout(pause)
      publishing = false
      lastPartyUrl = undefined
      live?.set(null)
      emitBroadcastState(INACTIVE_LIVE_ACTIVITY_STATE)
    }

    const start = () => {
      if (loading) return
      loading = true
      void loadSocial().then((loaded) => {
        if (disposed) return
        live = loaded.activity()
        if (loaded.onAccess) {
          unsubscribeAccess = loaded.onAccess((access: Access) => {
            if (disposed) return
            const wasKnown = accessKnown
            const wasAllowed = socialAllowed
            accessKnown = true
            socialAllowed = access.ready && access.activity
            const options = readSettings().liveActivity ?? DEFAULT_LIVE_ACTIVITY_SETTINGS
            if (options.autoWatchTogether && (!wasKnown || socialAllowed !== wasAllowed)) {
              show()
            } else {
              emitBroadcastState()
            }
          })
        } else {
          accessKnown = true
          socialAllowed = true
        }
        show()
      }, () => {
        loading = false
      })
    }

    const show = () => {
      if (disposed) return
      const settings = readSettings()
      const options = settings.liveActivity ?? DEFAULT_LIVE_ACTIVITY_SETTINGS
      if (!target.paused) {
        played = true
        pauseShown = false
        pauseExpired = false
        pauseDeadline = undefined
        optionsChangedWhilePaused = false
      }
      const watchPartyWanted = settings.shareLiveActivity && options.autoWatchTogether
      syncPartySubscription(watchPartyWanted)
      if (!settings.shareLiveActivity || !played || target.ended || !shouldShareLiveActivity(meta, options)) return hide()
      if (target.paused && (!options.showWhilePaused || pauseExpired)) return hide()
      if (!live) return start()

      let partyUrl: string | undefined
      if (options.autoWatchTogether) {
        if (!accessKnown) return
        if (socialAllowed) {
          const pState = partyStore.getState()
          if (pState.status === 'active' && pState.invite) {
            partyUrl = partyLink(partyBaseUrl(), pState.invite)
          } else if (pState.status === 'joining') {
            return
          } else if (partyOptedOutForVideo !== meta.videoId) {
            const videoId = meta.videoId.trim()
            if (videoId && meta.title?.trim()) {
              partyStore.setLocation(mediaPathOf(meta))
              prevPartyStatus = 'joining'
              void partyStore.create()
              return
            }
          }
        }
      }

      if (target.paused && pauseShown && partyUrl === lastPartyUrl && !optionsChangedWhilePaused) {
        emitBroadcastState()
        return
      }
      if (meta.isLive && liveAnchor?.videoId !== meta.videoId) liveAnchor = { videoId: meta.videoId, startedAt: now() }
      const activity = buildWatchLiveActivity({
        ...meta,
        currentTime: target.currentTime,
        duration: target.duration,
        playbackRate: target.playbackRate,
        liveStartedAt: meta.isLive ? liveAnchor?.startedAt : undefined,
        paused: target.paused,
        partyUrl,
      }, now(), options)
      if (!activity) return hide()
      if (target.paused) {
        const deadline = pauseDeadline ?? now() + PAUSED_FOR_MS
        pauseDeadline = deadline
        const remaining = Math.max(0, deadline - now())
        if (remaining === 0) {
          pauseExpired = true
          return hide()
        }
        clearTimeout(pause)
        pause = setTimeout(() => {
          pauseExpired = true
          hide()
        }, remaining)
      } else {
        clearTimeout(pause)
        pauseDeadline = undefined
      }
      live.set(activity)
      publishing = true
      lastPartyUrl = partyUrl
      pauseShown = target.paused
      optionsChangedWhilePaused = false
      emitBroadcastState()
    }

    let watched = readSettings()
    const unsubscribeSettings = onSettingsChange((next) => {
      const was = watched
      watched = next
      const options = (settings: WatchLiveActivitySettings) => settings.liveActivity ?? DEFAULT_LIVE_ACTIVITY_SETTINGS
      const prevOptions = options(was)
      const nextOptions = options(next)
      if (!prevOptions.autoWatchTogether && nextOptions.autoWatchTogether) {
        partyOptedOutForVideo = undefined
      }
      const changed = next.shareLiveActivity !== was.shareLiveActivity || !sameLiveActivitySettings(nextOptions, prevOptions)
      if (changed) {
        if (target.paused) optionsChangedWhilePaused = true
        show()
      }
    })
    show()

    return {
      update: (next) => {
        if (disposed) return
        if (next.videoId !== meta.videoId) {
          liveAnchor = undefined
          pauseShown = false
          pauseExpired = false
          pauseDeadline = undefined
          optionsChangedWhilePaused = false
          partyOptedOutForVideo = undefined
          lastPartyUrl = undefined
          played = !target.paused
          if (!played) hide()
        }
        meta = next
        show()
      },
      sync: show,
      getState: () => broadcastState,
      unbind: () => {
        if (disposed) return
        disposed = true
        clearTimeout(pause)
        unsubscribeSettings()
        unsubscribeAccess?.()
        unsubscribeAccess = undefined
        syncPartySubscription(false)
        publishing = false
        lastPartyUrl = undefined
        live?.end()
        emitBroadcastState(INACTIVE_LIVE_ACTIVITY_STATE)
      },
    }
  }

  const bindVideo = (
    video: HTMLVideoElement,
    initialMeta: WatchLiveActivityMetadata,
    bindingOptions?: LiveActivityBindingOptions,
  ): LiveActivityBindingHandle => {
    const handle = bind(video, initialMeta, bindingOptions)
    let lastTime = Number.isFinite(video.currentTime) ? video.currentTime : 0
    const onPlaybackEvent = () => {
      if (Number.isFinite(video.currentTime)) lastTime = video.currentTime
      handle.sync()
    }
    const onTimeUpdate = () => {
      const current = video.currentTime
      if (!Number.isFinite(current)) return
      const wrapped = lastTime - current > WRAP_SECONDS
      lastTime = current
      if (wrapped) handle.sync()
    }
    const events = ['play', 'playing', 'pause', 'ended', 'seeked', 'ratechange', 'durationchange', 'loadedmetadata'] as const
    for (const event of events) video.addEventListener(event, onPlaybackEvent)
    video.addEventListener('timeupdate', onTimeUpdate)
    return {
      update: handle.update,
      sync: handle.sync,
      getState: handle.getState,
      unbind: () => {
        for (const event of events) video.removeEventListener(event, onPlaybackEvent)
        video.removeEventListener('timeupdate', onTimeUpdate)
        handle.unbind()
      },
    }
  }

  return { bind, bindVideo }
}

/** Singleton controller coordinating FTube playback with `@banou/social` live activity. */
export const watchLiveActivity = createWatchLiveActivityController()
