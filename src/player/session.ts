import type { Storyboard } from '../frame/storyboard'
import type { ClipRange } from './clips'
import type { TheaterMode } from './theater'

import { useEffect, useState } from 'preact/hooks'

import { sameClipRange } from './clips'
import { exitDirectVideoPip, isVideoInPip } from './pip'
import { exitCompositePip, isAnyCompositePipActive } from './pip-composite'
import { clearQueue } from './queue'

import { getSettings, subscribeSettings, updateSettings } from '../settings'

export type PlayerKind = 'video' | 'short'

export type DockedShortItem = {
  id: string
  title?: string | null
  poster?: string | null
  channelName?: string | null
}

export type DockedShortsFeed = {
  items: readonly DockedShortItem[]
  cursor?: string | null
  seed?: string
  sequence?: string
  /** True when the user docked before the initial ShortsFeed query answered. */
  needsInitialFeed?: boolean
}

export type PlayerSession = {
  videoId?: string
  startAt?: number
  title?: string
  poster?: string
  channelName?: string
  kind: PlayerKind
  // Ordered Shorts feed carried across docked playback and Expand back to /shorts/<id>.
  shortsFeed?: DockedShortsFeed
  // the playlist the video is playing from, with its 0-based position, so the end of the video can move along the queue
  list?: string
  index?: number
  // the inline playback params of the card the video was opened from, which its playback reads the watch page with
  playerParams?: string
  theater: TheaterMode
  claimed: boolean
  // the index of the chapter playing, which the player publishes for the watch page's list and cards
  chapter: number
  // decoded video height of the active stream (`videoElement.videoHeight`) for default download quality matching
  playingHeight?: number
  // storyboard sprite sheets for the active Watch video, shared with clip/download timeline editors
  storyboards?: Storyboard[]
  // the list open beside the player, or over it in full screen
  panel?: VideoPanel
  // true while the live/video element is paused or ended so overlays suppress stale live chat
  paused: boolean
  // true when a newly opened session should start paused (for example a paused Short docked in composite PiP)
  startPaused?: boolean
  // Persists between consecutive videos, so a background playlist keeps its startup timeout.
  hasPlayed: boolean
  // active shared clip range when opened from `/watch?...&start=...&end=...`
  clip?: ClipRange
  // temporarily suspends Clip playback enforcement while the Share/Download dialog previews a clip range
  clipSuspended?: boolean
}

export type VideoPanel = 'chapters' | 'transcript'

let session: PlayerSession = {
  kind: 'video',
  theater: 'default',
  claimed: false,
  chapter: -1,
  paused: false,
  hasPlayed: false,
}
const listeners = new Set<() => void>()

const emit = () => {
  for (const listener of Array.from(listeners)) listener()
}

export const getPlayerSession = () => session

const update = (next: Partial<PlayerSession>) => {
  session = { ...session, ...next }
  emit()
}

/**
 * Show a video in the persistent player.
 *
 * Re-opening the video already playing never restarts it, and only takes its
 * title and its queue: the watch route calls this on every render pass that
 * has an id, and treating each one as a fresh open would restart playback
 * whenever the page re-rendered for an unrelated reason.
 */
export const openPlayer = (
  { videoId, startAt, clip, title, poster, channelName, kind, shortsFeed, list, index, playerParams, startPaused }: {
    videoId: string
    startAt?: number
    clip?: ClipRange
    title?: string
    poster?: string
    channelName?: string
    kind?: PlayerKind
    shortsFeed?: DockedShortsFeed
    list?: string
    index?: number
    playerParams?: string
    startPaused?: boolean
  },
) => {
  const nextKind = kind ?? 'video'
  const nextShortsFeed = nextKind === 'short'
    ? (shortsFeed ?? (session.kind === 'short' ? session.shortsFeed : undefined))
    : undefined
  const activeClip = nextKind === 'short' ? undefined : clip
  if (session.videoId === videoId) {
    const retitled = title !== undefined && title !== session.title
    const retyped = nextKind !== session.kind
    const repostered = poster !== undefined && poster !== session.poster
    const rechanneled = channelName !== undefined && channelName !== session.channelName
    const refeed = nextShortsFeed !== session.shortsFeed
    if (retitled || retyped || repostered || rechanneled || refeed || list !== session.list || index !== session.index) {
      update({
        title: title ?? session.title,
        poster: poster ?? session.poster,
        channelName: channelName ?? session.channelName,
        kind: nextKind,
        shortsFeed: nextShortsFeed,
        list,
        index,
      })
    }
    return
  }
  update({
    videoId,
    startAt: activeClip ? activeClip.start : startAt,
    clip: activeClip,
    clipSuspended: false,
    title,
    poster,
    channelName,
    kind: nextKind,
    shortsFeed: nextShortsFeed,
    list,
    index,
    playerParams,
    theater: getSettings().theater,
    chapter: -1,
    playingHeight: undefined,
    storyboards: undefined,
    panel: undefined,
    paused: Boolean(startPaused),
    startPaused: Boolean(startPaused),
  })
}

export const updateShortsFeed = (shortsFeed: DockedShortsFeed) => {
  if (session.kind === 'short') update({ shortsFeed })
}

/** Updates the active clip range for the currently open video without remounting playback. */
export const setPlayerClip = (clip: ClipRange | undefined, videoId = session.videoId) => {
  if (!videoId || session.videoId !== videoId) return
  if (sameClipRange(session.clip, clip) && !session.clipSuspended) return
  update({ clip, clipSuspended: false })
}

/** Leaves Clip playback mode cleanly while keeping playback and playhead intact. */
export const exitClipMode = () => {
  if (session.clip === undefined && !session.clipSuspended) return
  update({ clip: undefined, clipSuspended: false })
}

/** Suspends or resumes Clip playback clamping while an inline preview dialog scrubs the shared player. */
export const setClipPlaybackSuspended = (suspended: boolean) => {
  const next = Boolean(suspended)
  if (Boolean(session.clipSuspended) === next) return
  update({ clipSuspended: next })
}

const CLOSED_PLAYER_SESSION = {
  videoId: undefined,
  startAt: undefined,
  clip: undefined,
  clipSuspended: false,
  title: undefined,
  poster: undefined,
  channelName: undefined,
  kind: 'video' as const,
  shortsFeed: undefined,
  list: undefined,
  index: undefined,
  playerParams: undefined,
  theater: 'default' as const,
  chapter: -1,
  playingHeight: undefined,
  storyboards: undefined,
  panel: undefined,
  paused: false,
  startPaused: false,
  hasPlayed: false,
}

// the ONLY thing that closes the frame's SABR session: route unmount deliberately does not
/**
 * Stop playback entirely.
 *
 * This is the ONLY thing that closes the frame's SABR session now. Route
 * unmount deliberately does not, which is the whole point of the dock.
 */
export const closePlayer = () => {
  exitNativePip()
  clearQueue()
  update(CLOSED_PLAYER_SESSION)
}

export const setTheater = (theater: TheaterMode) => {
  update({ theater })
  if (getSettings().theater !== theater) updateSettings({ theater })
}

subscribeSettings((next) => {
  if (session.videoId && next.theater !== session.theater) update({ theater: next.theater })
})

export const setPlayingChapter = (chapter: number) => {
  if (chapter !== session.chapter) update({ chapter })
}

export const setPanel = (panel: VideoPanel | undefined) => {
  if (panel !== session.panel) update({ panel })
}

export const markPlayerPlayed = (videoId: string) => {
  if (session.videoId === videoId && !session.hasPlayed) update({ hasPlayed: true })
}

export const setPlayerPaused = (paused: boolean) => {
  if (paused !== session.paused) update({ paused })
}

export const setPlayerPlayingHeight = (playingHeight: number | undefined) => {
  if (playingHeight !== session.playingHeight) update({ playingHeight })
}

export const setPlayerStoryboards = (storyboards: Storyboard[] | undefined) => {
  if (storyboards !== session.storyboards) update({ storyboards })
}

export const usePlayerSession = () => {
  const [value, setValue] = useState(session)
  useEffect(() => {
    const listener = () => setValue(session)
    listeners.add(listener)
    // the store can have moved between the initial read and this effect
    listener()
    return () => {
      listeners.delete(listener)
    }
  }, [])
  return value
}

// MOVED with appendChild, never createPortal: a container change remounts a FRESH <video> and loses the MediaSource
let host: HTMLDivElement | undefined
let dock: HTMLElement | undefined

const ensureHost = () => {
  host ??= Object.assign(document.createElement('div'), { className: 'player-host' })
  return host
}

export const registerPlayerDock = (element: HTMLElement | null) => {
  dock = element ?? undefined
  if (dock && host && host.parentElement === null) dock.append(host)
}

/** True when `pathname` is a dedicated player route (/watch, /shorts/*, or /live/*). */
export const isPlayerDestination = (pathname: string): boolean =>
  pathname === '/watch'
  || pathname.startsWith('/watch/')
  || pathname.startsWith('/shorts/')
  || pathname.startsWith('/live/')

const isActiveInPip = (): boolean => {
  if (isAnyCompositePipActive()) return true
  const video = host?.querySelector('video')
  return Boolean(video && isVideoInPip(video, video.ownerDocument))
}

/**
 * Move the player into `slot`, or back to the dock when it is null.
 *
 * Called from a ref callback, so it runs with the element on mount and with
 * null on unmount, which is exactly the claim/release pair the dock needs.
 * When close-on-navigation is enabled and leaving to a non-player route without
 * an explicit miniplayer toggle or active PiP, close the session in the same
 * update so no miniplayer flashes.
 */
export const claimPlayer = (slot: HTMLElement | null) => {
  const element = ensureHost()
  const target = slot ?? dock
  if (target && element.parentElement !== target) target.append(element)
  if (!slot && getSettings().logoClosesMiniplayer && !explicitDockAllowed && session.videoId) {
    const dest = typeof window !== 'undefined' ? window.location.pathname : ''
    const keepingWatchOrLive = dest === '/watch' || dest.startsWith('/watch/') || dest.startsWith('/live/')
    if (!keepingWatchOrLive && !isActiveInPip()) {
      clearQueue()
      update({ ...CLOSED_PLAYER_SESSION, claimed: false })
      return
    }
  }
  if (session.claimed !== Boolean(slot)) update({ claimed: Boolean(slot) })
}

export const playerHost = ensureHost

let dockBlocked = false
let dockBlockSeq = 0
let explicitDockAllowed = false
let explicitDockSeq = 0

/**
 * Closes the in-page miniplayer as its Close button does, for an interaction that navigates. Until the task
 * ends canDockOnLeave() is false: the Shorts route docks a playing Short while it unmounts, in Preact's render
 * microtask after the click handler returns. A video in native picture-in-picture keeps playing.
 */
export const closeInPageMiniplayer = () => {
  // Composite PiP hands over cleanly to the dock across navigation. A Short Safari put in direct native
  // picture in picture is its slide's own element and leaves with the Shorts page, so it does not keep the dock open.
  const video = host?.querySelector('video')
  if (isAnyCompositePipActive() || (video && isVideoInPip(video, video.ownerDocument))) return
  if (session.videoId) closePlayer()
  dockBlocked = true
  const seq = ++dockBlockSeq
  setTimeout(() => {
    if (seq === dockBlockSeq) dockBlocked = false
  })
}

/** False from closeInPageMiniplayer() until the end of that task, when a route leaving must not dock its video. */
export const canDockOnLeave = () => !dockBlocked

/** Marks the current navigation task as an explicit miniplayer dock (for example the i shortcut or player button). */
export const allowNextMiniplayerDock = () => {
  explicitDockAllowed = true
  const seq = ++explicitDockSeq
  setTimeout(() => {
    if (seq === explicitDockSeq) explicitDockAllowed = false
  })
}

/** True during an explicit miniplayer dock task started by allowNextMiniplayerDock(). */
export const isExplicitMiniplayerDock = () => explicitDockAllowed

/**
 * Returns true when clicking `anchor` navigates away from player routes and should close any in-page miniplayer
 * when close-on-navigation is enabled. Leaves /watch, /shorts/*, /live/, external/new-tab/download/no-op links,
 * hash-only jumps, and links inside the miniplayer dock itself open.
 */
export const shouldCloseMiniplayerForAnchor = (
  anchor: Pick<HTMLAnchorElement, 'href' | 'target' | 'hasAttribute' | 'closest'>,
  currentLocation: Pick<Location, 'origin' | 'pathname' | 'search'>,
): boolean => {
  if (!anchor.href) return false
  if (anchor.target && anchor.target !== '_self') return false
  if (anchor.hasAttribute('download') || anchor.hasAttribute('data-no-nav')) return false
  if (anchor.closest('aside[aria-label="Miniplayer"]')) return false
  let parsed: URL
  try {
    parsed = new URL(anchor.href, `${currentLocation.origin}${currentLocation.pathname}${currentLocation.search}`)
  } catch {
    return false
  }
  if (parsed.origin !== currentLocation.origin) return false
  if (isPlayerDestination(parsed.pathname)) return false
  if (parsed.pathname === currentLocation.pathname && parsed.search === currentLocation.search && parsed.hash !== '') {
    return false
  }
  return true
}

export type NativePipController = {
  request: () => Promise<boolean> | boolean
  exit: () => void
  isActive: () => boolean
  hasPicture: () => boolean
}

const nativePipControllers: NativePipController[] = []

const activeNativePipController = (): NativePipController | undefined =>
  nativePipControllers.at(-1)

export const registerNativePipController = (controller: NativePipController): (() => void) => {
  nativePipControllers.push(controller)
  return () => {
    const index = nativePipControllers.indexOf(controller)
    if (index >= 0) nativePipControllers.splice(index, 1)
  }
}

export const requestNativePip = (): Promise<boolean> | boolean =>
  activeNativePipController()?.request() ?? false

export const exitNativePip = (): void => {
  activeNativePipController()?.exit()
  exitCompositePip()
  exitDirectVideoPip()
}

export const isNativePipActive = (): boolean => {
  if (isAnyCompositePipActive()) return true
  if (typeof document !== 'undefined' && document.pictureInPictureElement) return true
  return activeNativePipController()?.isActive() ?? false
}

export const hasActivePipPicture = (): boolean => {
  const controller = activeNativePipController()
  if (controller) return controller.hasPicture()
  return Boolean(session.playingHeight)
}
