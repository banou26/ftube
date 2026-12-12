import type { LiveActivity } from '@banou/social'
import type { LiveActivitySocial } from './live-activity-bridge'
import type { LiveActivitySettings } from './live-activity-settings'

import { FTUBE_SHARE_ORIGIN } from '../origins'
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

// Social drops a picture that is not https, so a poster that is not gets the video's own thumbnail in its place
const httpsOf = (raw: string | undefined): string | undefined => {
  const url = raw?.trim()
  if (!url) return undefined
  const full = url.startsWith('//') ? `https:${url}` : url
  return full.startsWith('https://') ? full : undefined
}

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

  const path = input.isShort
    ? `/shorts/${encodeURIComponent(videoId)}`
    : `/watch?v=${encodeURIComponent(videoId)}`
  const watchUrl = `${FTUBE_CANONICAL_ORIGIN}${path}`
  const links = options.showButtons

  const detail = options.showChannel ? input.channelName?.trim() || undefined : undefined
  const channelId = input.channelId?.trim()
  const channelUrl = detail && links && channelId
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
    ...(links ? { titleLink: watchUrl } : {}),
    ...(detail ? { detail, ...(channelUrl ? { detailLink: channelUrl } : {}) } : {}),
    ...(image ? { image, imageText, ...(links ? { imageLink: watchUrl } : {}) } : {}),
    ...(icon ? { icon, iconText: detail, ...(channelUrl ? { iconLink: channelUrl } : {}) } : {}),
    ...(links ? { link: watchUrl, buttons: [{ label: 'Watch on FTube', url: watchUrl }] } : {}),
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

/** Handle returned when a player binds its playback to live activity. */
export type LiveActivityBindingHandle = {
  update: (metadata: WatchLiveActivityMetadata) => void
  /** Sets the activity from the player as it is now, as each of its events does. */
  sync: () => void
  unbind: () => void
}

/** Settings slice read by the live activity controller. */
export type WatchLiveActivitySettings = {
  shareLiveActivity: boolean
  liveActivity?: LiveActivitySettings
}

/** Injectable dependencies for testing `createWatchLiveActivityController` without a browser shell. */
export type WatchLiveActivityDeps = {
  loadSocial?: () => Promise<Pick<LiveActivitySocial, 'activity'>>
  getSettings?: () => WatchLiveActivitySettings
  subscribeSettings?: (listener: (settings: WatchLiveActivitySettings) => void) => () => void
  now?: () => number
}

/**
 * Creates the controller binding FTube's players to Social's live activity. Each bound player is one session of its
 * own (`social.activity()`), made the first time it has something to show, never installing Social, and ended at
 * `unbind`. It shows nothing before the player first plays, nor while Share what I'm watching is off, its kind of
 * video is kept out, or the video ended, as Social does not end by itself an activity with no playback. Otherwise it
 * sets the activity at each player event, whether Social allows live activity or not, as the session shows it once
 * Social does; a pause, with Keep showing while paused on, is set once, and shows until the next play or for
 * PAUSED_FOR_MS.
 */
export const createWatchLiveActivityController = (deps: WatchLiveActivityDeps = {}) => {
  const loadSocial = deps.loadSocial ?? loadLiveActivitySocial
  const readSettings = deps.getSettings ?? getSettings
  const onSettingsChange = deps.subscribeSettings ?? subscribeSettings
  const now = deps.now ?? (() => Date.now())

  const bind = (
    target: LiveActivityPlaybackTarget,
    initialMeta: WatchLiveActivityMetadata,
  ): LiveActivityBindingHandle => {
    let meta = initialMeta
    let disposed = false
    let played = false
    let loading = false
    let live: ReturnType<LiveActivitySocial['activity']> | undefined
    // the pause the player is in has been shown, which it is only once
    let pauseShown = false
    let pause: ReturnType<typeof setTimeout> | undefined
    let liveAnchor: { videoId: string, startedAt: number } | undefined

    const hide = () => {
      clearTimeout(pause)
      live?.set(null)
    }

    const start = () => {
      if (loading) return
      loading = true
      void loadSocial().then((loaded) => {
        if (disposed) return
        live = loaded.activity()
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
      }
      if (!settings.shareLiveActivity || !played || target.ended || !shouldShareLiveActivity(meta, options)) return hide()
      if (target.paused && !options.showWhilePaused) return hide()
      if (!live) return start()
      if (target.paused && pauseShown) return
      if (meta.isLive && liveAnchor?.videoId !== meta.videoId) liveAnchor = { videoId: meta.videoId, startedAt: now() }
      const activity = buildWatchLiveActivity({
        ...meta,
        currentTime: target.currentTime,
        duration: target.duration,
        playbackRate: target.playbackRate,
        liveStartedAt: meta.isLive ? liveAnchor?.startedAt : undefined,
        paused: target.paused,
      }, now(), options)
      if (!activity) return hide()
      clearTimeout(pause)
      live.set(activity)
      pauseShown = target.paused
      if (target.paused) pause = setTimeout(hide, PAUSED_FOR_MS)
    }

    let watched = readSettings()
    const unsubscribeSettings = onSettingsChange((next) => {
      const was = watched
      watched = next
      const options = (settings: WatchLiveActivitySettings) => settings.liveActivity ?? DEFAULT_LIVE_ACTIVITY_SETTINGS
      if (next.shareLiveActivity !== was.shareLiveActivity || !sameLiveActivitySettings(options(next), options(was))) show()
    })
    show()

    return {
      update: (next) => {
        if (disposed) return
        if (next.videoId !== meta.videoId) {
          liveAnchor = undefined
          pauseShown = false
          played = !target.paused
          if (!played) hide()
        }
        meta = next
        show()
      },
      sync: show,
      unbind: () => {
        if (disposed) return
        disposed = true
        clearTimeout(pause)
        unsubscribeSettings()
        live?.end()
      },
    }
  }

  const bindVideo = (video: HTMLVideoElement, initialMeta: WatchLiveActivityMetadata): LiveActivityBindingHandle => {
    const handle = bind(video, initialMeta)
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
