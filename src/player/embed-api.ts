import type { PlaybackRefusal } from '../frame/protocol'

import { formatYoutubeQualityLabel, parseEmbedQuality } from './embed-params'

export const EMBED_PLAYER_STATE = {
  UNSTARTED: -1,
  ENDED: 0,
  PLAYING: 1,
  PAUSED: 2,
  BUFFERING: 3,
  CUED: 5,
} as const

export type EmbedPlayerState = (typeof EMBED_PLAYER_STATE)[keyof typeof EMBED_PLAYER_STATE]

export const EMBED_ERROR_CODE = {
  INVALID_PARAM: 2,
  HTML5_ERROR: 5,
  NOT_FOUND: 100,
  NOT_EMBEDDABLE: 150,
} as const

export type EmbedErrorCode = (typeof EMBED_ERROR_CODE)[keyof typeof EMBED_ERROR_CODE]

/** The code a host hears for a video that YouTube refuses. */
export const refusalErrorCode = ({ title, description }: Pick<PlaybackRefusal, 'title' | 'description'>): EmbedErrorCode =>
  /unavailable|private|removed|deleted|not available|no longer available/i.test(`${title} ${description ?? ''}`)
    ? EMBED_ERROR_CODE.NOT_FOUND
    : EMBED_ERROR_CODE.NOT_EMBEDDABLE

/** Mutable desired state shared between the JS API bridge and VideoPlayer startup. */
export type EmbedLiveControl = {
  muted?: boolean
  volume?: number
  playbackRate?: number
  desiredPlaying?: boolean
  pendingSeek?: number
  quality?: 'auto' | number
}

export type EmbedIncomingMessage = {
  event: string
  id?: string | number
  channel?: string
  func?: string
  args?: unknown[]
}

export type EmbedApiInfo = {
  playerState: EmbedPlayerState
  currentTime: number
  duration: number
  muted: boolean
  volume: number
  playbackRate: number
  playbackQuality: string
  availableQualityLevels: string[]
  videoLoadedFraction: number
  playlist?: string[]
  playlistIndex?: number
  videoData?: {
    video_id?: string
    title?: string
    author?: string
  }
  videoUrl?: string
}

export type EmbedLoadVideoArg = {
  videoId: string
  startSeconds?: number
  endSeconds?: number
  suggestedQuality?: 'auto' | number
}

export type EmbedLoadPlaylistArg = {
  list?: string
  listType?: string
  index?: number
  startSeconds?: number
  playlist?: string[]
}

export type EmbedApiCommands = {
  playVideo: () => void
  pauseVideo: () => void
  stopVideo: () => void
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void
  mute: () => void
  unMute: () => void
  setVolume: (volume: number) => void
  setPlaybackRate: (rate: number) => void
  setPlaybackQuality: (quality: 'auto' | number) => void
  setLoop: (loop: boolean) => void
  setShuffle: (shuffle: boolean) => void
  nextVideo: () => void
  previousVideo: () => void
  playVideoAt: (index: number) => void
  loadVideoById: (options: EmbedLoadVideoArg) => void
  cueVideoById: (options: EmbedLoadVideoArg) => void
  loadPlaylist: (options: EmbedLoadPlaylistArg) => void
  cuePlaylist: (options: EmbedLoadPlaylistArg) => void
  setOption: (moduleName: string, option: string, value: unknown) => void
}

export { formatYoutubeQualityLabel as mapQualityHeightToYoutubeLabel, parseEmbedQuality as parseYoutubeQualityLabelToHeight }

/** Derives YouTube's numeric `PlayerState` code from player flags and media state. */
export const deriveEmbedPlayerState = (input: {
  hasVideo: boolean
  cued: boolean
  loading: boolean
  buffering: boolean
  seeking: boolean
  ended: boolean
  paused: boolean
  currentTime: number
  hasFrame: boolean
}): EmbedPlayerState => {
  if (!input.hasVideo) return EMBED_PLAYER_STATE.UNSTARTED
  if (input.ended) return EMBED_PLAYER_STATE.ENDED
  if (input.cued) return EMBED_PLAYER_STATE.CUED
  if (!input.paused) {
    if (input.buffering || input.seeking || (input.loading && !input.hasFrame)) {
      return EMBED_PLAYER_STATE.BUFFERING
    }
    return EMBED_PLAYER_STATE.PLAYING
  }
  if (input.loading && !input.hasFrame) return EMBED_PLAYER_STATE.UNSTARTED
  if (input.hasFrame || input.currentTime > 0) return EMBED_PLAYER_STATE.PAUSED
  return EMBED_PLAYER_STATE.UNSTARTED
}

/** Parses incoming `window.postMessage` data from YouTube-compatible hosts. */
export const parseEmbedIncomingMessage = (raw: unknown): EmbedIncomingMessage | undefined => {
  let value: unknown = raw
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed.startsWith('{')) return undefined
    try {
      value = JSON.parse(trimmed)
    } catch {
      return undefined
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  if (typeof record.event !== 'string' || !record.event) return undefined
  return {
    event: record.event,
    ...(typeof record.id === 'string' || typeof record.id === 'number' ? { id: record.id } : {}),
    ...(typeof record.channel === 'string' ? { channel: record.channel } : {}),
    ...(typeof record.func === 'string' ? { func: record.func } : {}),
    ...(Array.isArray(record.args) ? { args: record.args } : {}),
  }
}

/** Formats an outgoing YouTube IFrame API `postMessage` payload string. */
export const formatEmbedOutgoingMessage = (
  event: string,
  info: unknown,
  id: number | string = 1,
): string => JSON.stringify({ event, info, id, channel: 'widget' })

const parseFiniteNumber = (value: unknown): number | undefined => {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}

const parseVideoCommandArgs = (args: unknown[]): EmbedLoadVideoArg | undefined => {
  const first = args[0]
  if (typeof first === 'string' && first.trim()) {
    const startSeconds = parseFiniteNumber(args[1])
    const suggestedQuality = parseEmbedQuality(args[2])
    return {
      videoId: first.trim(),
      ...(startSeconds !== undefined ? { startSeconds } : {}),
      ...(suggestedQuality !== undefined ? { suggestedQuality } : {}),
    }
  }
  if (first && typeof first === 'object' && !Array.isArray(first)) {
    const obj = first as Record<string, unknown>
    const videoId = typeof obj.videoId === 'string' ? obj.videoId.trim() : ''
    if (!videoId) return undefined
    const startSeconds = parseFiniteNumber(obj.startSeconds)
    const endSeconds = parseFiniteNumber(obj.endSeconds)
    const suggestedQuality = parseEmbedQuality(obj.suggestedQuality)
    return {
      videoId,
      ...(startSeconds !== undefined ? { startSeconds } : {}),
      ...(endSeconds !== undefined ? { endSeconds } : {}),
      ...(suggestedQuality !== undefined ? { suggestedQuality } : {}),
    }
  }
  return undefined
}

const parsePlaylistCommandArgs = (args: unknown[]): EmbedLoadPlaylistArg | undefined => {
  const first = args[0]
  if (Array.isArray(first)) {
    const playlist = first.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map(item => item.trim())
    const index = parseFiniteNumber(args[1])
    const startSeconds = parseFiniteNumber(args[2])
    return {
      playlist,
      ...(index !== undefined ? { index } : {}),
      ...(startSeconds !== undefined ? { startSeconds } : {}),
    }
  }
  if (typeof first === 'string' && first.trim()) {
    const trimmed = first.trim()
    const index = parseFiniteNumber(args[1])
    const startSeconds = parseFiniteNumber(args[2])
    if (trimmed.includes(',')) {
      const playlist = trimmed.split(',').map(item => item.trim()).filter(Boolean)
      return {
        playlist,
        ...(index !== undefined ? { index } : {}),
        ...(startSeconds !== undefined ? { startSeconds } : {}),
      }
    }
    return {
      list: trimmed,
      ...(index !== undefined ? { index } : {}),
      ...(startSeconds !== undefined ? { startSeconds } : {}),
    }
  }
  if (first && typeof first === 'object' && !Array.isArray(first)) {
    const obj = first as Record<string, unknown>
    const listArg = obj.list
    const playlist = Array.isArray(listArg)
      ? listArg.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map(item => item.trim())
      : undefined
    const list = typeof listArg === 'string' && listArg.trim() ? listArg.trim() : undefined
    const listType = typeof obj.listType === 'string' && obj.listType.trim() ? obj.listType.trim() : undefined
    const index = parseFiniteNumber(obj.index)
    const startSeconds = parseFiniteNumber(obj.startSeconds)
    if (!list && (!playlist || playlist.length === 0)) return undefined
    return {
      ...(list ? { list } : {}),
      ...(playlist ? { playlist } : {}),
      ...(listType ? { listType } : {}),
      ...(index !== undefined ? { index } : {}),
      ...(startSeconds !== undefined ? { startSeconds } : {}),
    }
  }
  return undefined
}

const PLAYING_TICK_MS = 250

export type EmbedApiBridge = {
  notifyStateChange: (state: EmbedPlayerState) => void
  notifyInfo: (patch?: Partial<EmbedApiInfo>) => void
  notifyRateChange: (rate: number) => void
  notifyQualityChange: (quality: number | 'auto') => void
  notifyError: (code: EmbedErrorCode) => void
  clearError: () => void
  destroy: () => void
}

/**
 * Mounts YouTube's `postMessage` widget bridge inside an embed document.
 *
 * Answers `listening` immediately with `initialDelivery` and `onReady` so host handshakes
 * do not stall while video playback initializes, and forwards commands into `commands`.
 */
export const createEmbedApiBridge = ({
  targetWindow = typeof window !== 'undefined' ? window : undefined,
  parentWindow = typeof window !== 'undefined' ? window.parent : undefined,
  expectedOrigin,
  initialWidgetId = 1,
  getInfo,
  commands,
}: {
  targetWindow?: Window
  parentWindow?: Window | null
  expectedOrigin?: string
  initialWidgetId?: string | number
  getInfo: () => EmbedApiInfo
  commands: EmbedApiCommands
}): EmbedApiBridge => {
  let widgetId: string | number = initialWidgetId
  let listening = false
  let replyOrigin = expectedOrigin ?? '*'
  let lastState: EmbedPlayerState | undefined
  let pendingError: EmbedErrorCode | undefined
  let playTimer: ReturnType<typeof setInterval> | undefined

  const stopPlayTick = () => {
    if (playTimer === undefined) return
    clearInterval(playTimer)
    playTimer = undefined
  }

  const post = (event: string, info: unknown) => {
    if (!listening || !parentWindow || parentWindow === targetWindow) return
    const targetOrigin = expectedOrigin ?? replyOrigin
    try {
      parentWindow.postMessage(formatEmbedOutgoingMessage(event, info, widgetId), targetOrigin)
    } catch {
      // Ignore postMessage failures when the host navigated away or disallowed targetOrigin.
    }
  }

  const syncPlayTick = (state: EmbedPlayerState) => {
    if (state === EMBED_PLAYER_STATE.PLAYING) {
      if (playTimer === undefined) {
        playTimer = setInterval(() => {
          post('infoDelivery', getInfo())
        }, PLAYING_TICK_MS)
      }
      return
    }
    stopPlayTick()
  }

  const dispatchCommand = (func: string, args: unknown[]) => {
    switch (func) {
      case 'playVideo':
        commands.playVideo()
        return
      case 'pauseVideo':
        commands.pauseVideo()
        return
      case 'stopVideo':
        commands.stopVideo()
        return
      case 'seekTo': {
        const seconds = parseFiniteNumber(args[0])
        if (seconds !== undefined) {
          commands.seekTo(seconds, typeof args[1] === 'boolean' ? args[1] : undefined)
        }
        return
      }
      case 'mute':
        commands.mute()
        return
      case 'unMute':
        commands.unMute()
        return
      case 'setVolume': {
        const volume = parseFiniteNumber(args[0])
        if (volume !== undefined) commands.setVolume(volume)
        return
      }
      case 'setPlaybackRate': {
        const rate = parseFiniteNumber(args[0])
        if (rate !== undefined) commands.setPlaybackRate(rate)
        return
      }
      case 'setPlaybackQuality': {
        const quality = parseEmbedQuality(args[0])
        if (quality !== undefined) commands.setPlaybackQuality(quality)
        return
      }
      case 'setLoop':
        commands.setLoop(Boolean(args[0]))
        return
      case 'setShuffle':
        commands.setShuffle(Boolean(args[0]))
        return
      case 'nextVideo':
        commands.nextVideo()
        return
      case 'previousVideo':
        commands.previousVideo()
        return
      case 'playVideoAt': {
        const index = parseFiniteNumber(args[0])
        if (index !== undefined) commands.playVideoAt(Math.trunc(index))
        return
      }
      case 'loadVideoById': {
        const parsed = parseVideoCommandArgs(args)
        if (parsed) commands.loadVideoById(parsed)
        return
      }
      case 'cueVideoById': {
        const parsed = parseVideoCommandArgs(args)
        if (parsed) commands.cueVideoById(parsed)
        return
      }
      case 'loadPlaylist': {
        const parsed = parsePlaylistCommandArgs(args)
        if (parsed) commands.loadPlaylist(parsed)
        return
      }
      case 'cuePlaylist': {
        const parsed = parsePlaylistCommandArgs(args)
        if (parsed) commands.cuePlaylist(parsed)
        return
      }
      case 'setOption': {
        const moduleName = typeof args[0] === 'string' ? args[0] : ''
        const option = typeof args[1] === 'string' ? args[1] : ''
        if (moduleName && option) commands.setOption(moduleName, option, args[2])
        return
      }
      case 'addEventListener':
      case 'removeEventListener':
        return
    }
  }

  const onMessage = (event: MessageEvent) => {
    if (parentWindow && parentWindow !== targetWindow && event.source !== parentWindow) return
    if (expectedOrigin && event.origin !== expectedOrigin) return
    const msg = parseEmbedIncomingMessage(event.data)
    if (!msg) return
    if (!expectedOrigin && event.origin && event.origin !== 'null') replyOrigin = event.origin

    if (msg.event === 'listening') {
      listening = true
      if (msg.id !== undefined) widgetId = msg.id
      const initial = getInfo()
      lastState = initial.playerState
      post('initialDelivery', initial)
      post('onReady', null)
      if (pendingError !== undefined) {
        const queuedError = pendingError
        pendingError = undefined
        post('onError', queuedError)
      }
      syncPlayTick(initial.playerState)
      return
    }

    if (msg.event === 'command' && msg.func) {
      dispatchCommand(msg.func, msg.args ?? [])
    }
  }

  targetWindow?.addEventListener('message', onMessage)

  return {
    notifyStateChange: (state) => {
      syncPlayTick(state)
      if (state === lastState) return
      lastState = state
      post('infoDelivery', { ...getInfo(), playerState: state })
      post('onStateChange', state)
    },
    notifyInfo: (patch) => {
      const info = patch ? { ...getInfo(), ...patch } : getInfo()
      post('infoDelivery', info)
    },
    notifyRateChange: (rate) => {
      post('infoDelivery', { ...getInfo(), playbackRate: rate })
      post('onPlaybackRateChange', rate)
    },
    notifyQualityChange: (quality) => {
      const label = formatYoutubeQualityLabel(quality)
      post('infoDelivery', { ...getInfo(), playbackQuality: label })
      post('onPlaybackQualityChange', label)
    },
    notifyError: (code) => {
      if (listening) {
        pendingError = undefined
        post('onError', code)
        return
      }
      pendingError = code
    },
    clearError: () => {
      pendingError = undefined
    },
    destroy: () => {
      stopPlayTick()
      targetWindow?.removeEventListener('message', onMessage)
    },
  }
}
