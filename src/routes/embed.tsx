import type { TargetedEvent } from 'preact'
import type { EmbedApiInfo, EmbedErrorCode, EmbedLiveControl, EmbedPlayerState } from '../player/embed-api'
import type { EmbedConfig } from '../player/embed-params'
import type { UpNext } from '../player/up-next'
import type { EmbedControllerHandle } from '../player/video-player'

import { css } from '@emotion/react'
import { Play } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { useQuery } from 'urql'
import { useLocation, useSearch } from 'wouter'

import { useDocumentTitle } from '../app'
import { PlaylistViewDocument } from '../generated/graphql'
import { useSponsorSegments } from '../player/sponsorblock'
import { nextQueueIndex, previousQueueIndex } from '../player/up-next'
import { WATCH_META_QUERY } from '../player/watch-query'
import {
  createEmbedApiBridge,
  deriveEmbedPlayerState,
  EMBED_ERROR_CODE,
  EMBED_PLAYER_STATE,
  mapQualityHeightToYoutubeLabel,
} from '../player/embed-api'
import { embedOrigin, parseEmbedRoute } from '../player/embed-params'
import VideoPlayer from '../player/video-player'

const embedStyle = css`
  position: fixed;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: #000;
  color: #ffffff;
  font-family: Roboto, Arial, sans-serif;

  &[data-embed-bg='transparent'] {
    background: transparent;
  }

  &[data-embed-color='white'] {
    --embed-accent: #ffffff;
    --embed-accent-ink: #0f0f0f;
  }

  .embed-frame {
    position: relative;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: inherit;
    container: player / inline-size;
  }

  .embed-title-bar {
    position: absolute;
    inset: 0 0 auto;
    z-index: 3;
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 1.2rem;
    padding: 1.4rem 1.6rem 3.2rem;
    background: linear-gradient(to bottom, rgba(0, 0, 0, 0.72) 0%, rgba(0, 0, 0, 0.32) 60%, transparent 100%);
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.2s ease;
  }

  .embed-frame[data-embed-paused='true'] .embed-title-bar,
  .embed-frame:hover .embed-title-bar,
  .embed-frame:focus-within .embed-title-bar,
  .embed-facade .embed-title-bar {
    opacity: 1;
    pointer-events: auto;
  }

  .embed-title-meta {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }

  .embed-title-link {
    overflow: hidden;
    color: #ffffff;
    font-size: 1.6rem;
    font-weight: 500;
    line-height: 2.2rem;
    text-overflow: ellipsis;
    white-space: nowrap;
    text-shadow: 0 1px 3px rgba(0, 0, 0, 0.75);
  }

  .embed-title-link:hover {
    text-decoration: underline;
  }

  .embed-channel-link {
    overflow: hidden;
    color: rgba(255, 255, 255, 0.82);
    font-size: 1.3rem;
    line-height: 1.8rem;
    text-overflow: ellipsis;
    white-space: nowrap;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.75);
  }

  .embed-channel-link:hover {
    color: #ffffff;
    text-decoration: underline;
  }

  .embed-facade {
    position: relative;
    width: 100%;
    height: 100%;
    display: grid;
    place-items: center;
    background: inherit;
    cursor: pointer;
  }

  .embed-poster {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
    pointer-events: none;
  }

  &[data-embed-fit='cover'] .embed-poster {
    object-fit: cover;
  }

  .embed-play {
    position: relative;
    z-index: 2;
    display: grid;
    place-items: center;
    width: 6.8rem;
    height: 4.8rem;
    border: none;
    border-radius: 1.4rem;
    background: rgba(15, 15, 15, 0.82);
    color: #ffffff;
    cursor: pointer;
    transition: background 0.15s ease, transform 0.15s ease;
  }

  .embed-facade:hover .embed-play,
  .embed-play:focus-visible {
    background: var(--embed-accent, var(--brand-red, #ff0033));
    color: var(--embed-accent-ink, #ffffff);
    transform: scale(1.04);
  }

  .embed-play:focus-visible {
    outline: 2px solid #ffffff;
    outline-offset: 3px;
  }

  .embed-status {
    position: relative;
    width: 100%;
    height: 100%;
    display: grid;
    place-content: center;
    padding: 2.4rem;
    text-align: center;
    color: rgba(255, 255, 255, 0.85);
    font-size: 1.5rem;
    font-weight: 500;
  }
`

type QueueState = {
  routeKey: string
  items: string[]
  index: number
  videoId?: string
  listId?: string
  startAt?: number
  endAt?: number
  cued: boolean
  loadNonce: number
}

const initialQueueFromConfig = (config: EmbedConfig): string[] => {
  if (config.playlist.length > 0) {
    if (config.videoId && config.playlist.length === 1 && config.playlist[0] === config.videoId) {
      return [config.videoId]
    }
    if (config.videoId && !config.playlist.includes(config.videoId)) {
      return [config.videoId, ...config.playlist]
    }
    return [...config.playlist]
  }
  return config.videoId ? [config.videoId] : []
}

const createInitialQueueState = (routeKey: string, config: EmbedConfig): QueueState => {
  const items = initialQueueFromConfig(config)
  const foundIndex = config.videoId ? items.indexOf(config.videoId) : -1
  const index = foundIndex >= 0
    ? foundIndex
    : config.list && config.index !== undefined && items.length > 0
      ? Math.min(items.length - 1, Math.max(0, config.index - 1))
      : 0
  return {
    routeKey,
    items,
    index,
    videoId: config.videoId ?? items[index],
    listId: config.list,
    startAt: config.start,
    endAt: config.end,
    cued: !config.autoplay,
    loadNonce: 0,
  }
}

/** Standalone YouTube-compatible embed player rendered for `/embed` and `/embed/:id`. */
const EmbedPage = () => {
  const [pathname] = useLocation()
  const search = useSearch()
  const routeKey = `${pathname}${search ? `?${search}` : ''}`
  const config = useMemo(() => parseEmbedRoute(pathname, search), [pathname, search])
  const hostOrigin = embedOrigin()

  const [queueState, setQueueState] = useState<QueueState>(() => createInitialQueueState(routeKey, config))
  const [loop, setLoop] = useState(() => config.loop)
  const [shuffle, setShuffle] = useState(false)
  const [started, setStarted] = useState(() => config.autoplay || config.chromeless)
  const [fatalError, setFatalError] = useState<string | undefined>(undefined)
  const [posterTier, setPosterTier] = useState<'maxres' | 'hq' | 'none'>('maxres')
  const [playerPaused, setPlayerPaused] = useState(() => !config.autoplay)
  const [currentState, setCurrentState] = useState<EmbedPlayerState>(EMBED_PLAYER_STATE.UNSTARTED)

  const liveControlRef = useRef<EmbedLiveControl>({
    muted: config.mute,
    ...(config.volume !== undefined ? { volume: config.volume } : {}),
    ...(config.playbackRate !== undefined ? { playbackRate: config.playbackRate } : {}),
    ...(config.quality !== undefined ? { quality: config.quality } : {}),
    desiredPlaying: config.autoplay,
  })
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const controllerRef = useRef<EmbedControllerHandle | undefined>(undefined)
  const bridgeRef = useRef<ReturnType<typeof createEmbedApiBridge> | undefined>(undefined)

  useEffect(() => {
    const nextQueue = createInitialQueueState(routeKey, config)
    liveControlRef.current = {
      muted: config.mute,
      ...(config.volume !== undefined ? { volume: config.volume } : {}),
      ...(config.playbackRate !== undefined ? { playbackRate: config.playbackRate } : {}),
      ...(config.quality !== undefined ? { quality: config.quality } : {}),
      desiredPlaying: config.autoplay,
    }
    setQueueState(nextQueue)
    setLoop(config.loop)
    setShuffle(false)
    setStarted(config.autoplay || config.chromeless)
    setFatalError(undefined)
    setPosterTier('maxres')
    setPlayerPaused(!config.autoplay)
    bridgeRef.current?.clearError()
  }, [routeKey, config])

  useEffect(() => {
    const docStyle = document.documentElement.style
    const bodyStyle = document.body.style
    const prevDocOverflow = docStyle.overflow
    const prevBodyOverflow = bodyStyle.overflow
    const prevBodyMargin = bodyStyle.margin
    const prevDocBg = docStyle.background
    const prevBodyBg = bodyStyle.background
    const bg = config.background === 'transparent' ? 'transparent' : '#000'
    docStyle.overflow = 'hidden'
    bodyStyle.overflow = 'hidden'
    bodyStyle.margin = '0'
    docStyle.background = bg
    bodyStyle.background = bg
    return () => {
      docStyle.overflow = prevDocOverflow
      bodyStyle.overflow = prevBodyOverflow
      bodyStyle.margin = prevBodyMargin
      docStyle.background = prevDocBg
      bodyStyle.background = prevBodyBg
    }
  }, [config.background])

  const playlistQueryActive = Boolean(queueState.listId && queueState.items.length === 0)
  const [{ data: playlistData, error: playlistError, fetching: playlistFetching }] = useQuery({
    query: PlaylistViewDocument,
    variables: { id: queueState.listId ?? '' },
    pause: !playlistQueryActive,
  })

  useEffect(() => {
    const items = playlistData?.playlist?.items?.map(item => item.video.id).filter(Boolean)
    if (!items || items.length === 0) return
    setQueueState((prev) => {
      if (!prev.listId || prev.items.length > 0) return prev
      const foundIndex = prev.videoId ? items.indexOf(prev.videoId) : -1
      const targetIndex = foundIndex >= 0
        ? foundIndex
        : config.index !== undefined
          ? Math.min(items.length - 1, Math.max(0, config.index - 1))
          : 0
      return {
        ...prev,
        items,
        index: targetIndex,
        videoId: prev.videoId ?? items[targetIndex],
      }
    })
  }, [playlistData, config.index])

  const activeVideoId = queueState.videoId
  const [{ data: watchData, fetching: watchFetching }] = useQuery({
    query: WATCH_META_QUERY,
    variables: {
      id: activeVideoId ?? '',
      ...(queueState.listId ? { playlistId: queueState.listId, playlistIndex: queueState.index } : {}),
    },
    pause: !activeVideoId,
  })
  const rawWatch = watchData?.watch
  const watch = rawWatch?.id === activeVideoId ? rawWatch : undefined

  useEffect(() => {
    const playlistInfo = watch?.playlist
    const playlistItems = playlistInfo?.items?.map(item => item.id).filter(Boolean)
    if (!playlistInfo || !playlistItems || playlistItems.length === 0) return
    setQueueState((prev) => {
      if (!prev.listId || prev.items.length > 0) return prev
      const index = playlistInfo.currentIndex ?? (prev.videoId ? Math.max(0, playlistItems.indexOf(prev.videoId)) : 0)
      return {
        ...prev,
        items: playlistItems,
        index,
      }
    })
  }, [watch?.playlist])

  useDocumentTitle(watch?.title ?? undefined)

  useEffect(() => {
    setPosterTier('maxres')
    setFatalError(undefined)
  }, [activeVideoId])

  const missingVideo = !activeVideoId && !playlistFetching && (!queueState.listId || Boolean(playlistError) || queueState.items.length === 0)

  const segments = useSponsorSegments(config.sponsorBlock && started ? activeVideoId : undefined, config.sponsorBlock)

  const watchHref = activeVideoId
    ? `${hostOrigin}/watch?v=${encodeURIComponent(activeVideoId)}${queueState.listId ? `&list=${encodeURIComponent(queueState.listId)}` : ''}`
    : undefined
  const channelHref = watch?.channel?.id ? `${hostOrigin}/channel/${encodeURIComponent(watch.channel.id)}` : undefined

  const playAtQueueIndex = useCallback((nextIndex: number) => {
    setQueueState((prev) => {
      const targetId = prev.items[nextIndex]
      if (!targetId) return prev
      liveControlRef.current.pendingSeek = undefined
      liveControlRef.current.desiredPlaying = true
      return {
        ...prev,
        index: nextIndex,
        videoId: targetId,
        startAt: 0,
        endAt: undefined,
        cued: false,
      }
    })
    setFatalError(undefined)
    setStarted(true)
    bridgeRef.current?.clearError()
  }, [])

  const onNextVideo = useMemo(() => {
    const count = queueState.items.length
    if (count < 2) return undefined
    const target = nextQueueIndex(queueState.index, count, { loop, shuffle })
    return target !== undefined ? () => playAtQueueIndex(target) : undefined
  }, [queueState.items.length, queueState.index, loop, shuffle, playAtQueueIndex])

  const onPreviousVideo = useMemo(() => {
    const count = queueState.items.length
    if (count < 2) return undefined
    const target = previousQueueIndex(queueState.index, count, { loop })
    return target !== undefined ? () => playAtQueueIndex(target) : undefined
  }, [queueState.items.length, queueState.index, loop, playAtQueueIndex])

  const relatedSuggestions = useMemo<UpNext[]>(() => {
    if (!activeVideoId || !watch?.related) return []
    const ownerChannelId = watch.channel?.id
    return watch.related
      .filter((item) => {
        if (item.id === activeVideoId || item.isShort) return false
        if (config.rel === 0 && ownerChannelId) return item.channel?.id === ownerChannelId
        return true
      })
      .map(item => ({
        id: item.id,
        title: item.title,
        thumbnail: item.thumbnail,
        channel: item.channel ? { name: item.channel.name } : undefined,
      }))
  }, [activeVideoId, watch?.related, watch?.channel?.id, config.rel])

  const latestRef = useRef({
    config,
    queueState,
    loop,
    shuffle,
    started,
    watch,
    activeVideoId,
    onNextVideo,
    onPreviousVideo,
    playAtQueueIndex,
  })
  latestRef.current = {
    config,
    queueState,
    loop,
    shuffle,
    started,
    watch,
    activeVideoId,
    onNextVideo,
    onPreviousVideo,
    playAtQueueIndex,
  }

  const readApiInfo = useCallback((): EmbedApiInfo => {
    const stateSnap = latestRef.current
    const video = videoRef.current
    const ctrl = controllerRef.current
    const live = liveControlRef.current
    const hasVideo = Boolean(stateSnap.activeVideoId)
    const duration = video && Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0
    const currentTime = video && Number.isFinite(video.currentTime)
      ? video.currentTime
      : (live.pendingSeek ?? stateSnap.queueState.startAt ?? 0)
    const bufferedEnd = video && video.buffered.length > 0 ? video.buffered.end(video.buffered.length - 1) : 0
    const videoLoadedFraction = duration > 0 ? Math.min(1, Math.max(0, bufferedEnd / duration)) : 0
    const muted = video ? video.muted : (live.muted ?? stateSnap.config.mute)
    const volumeFloat = video ? video.volume : (live.volume ?? stateSnap.config.volume ?? 1)
    const playbackRate = video ? video.playbackRate : (live.playbackRate ?? stateSnap.config.playbackRate ?? 1)
    const activeVariant = ctrl?.player.getVariantTracks().find(track => track.active)
    const activeHeight = activeVariant?.height ?? (video && video.videoHeight > 0 ? video.videoHeight : undefined)
    const playbackQuality = mapQualityHeightToYoutubeLabel(live.quality ?? activeHeight ?? stateSnap.config.quality)
    const availableQualityLevels = ctrl?.heights.length
      ? [...new Set(ctrl.heights.map(height => mapQualityHeightToYoutubeLabel(height)))]
      : []

    const derivedState = deriveEmbedPlayerState({
      hasVideo,
      cued: stateSnap.queueState.cued,
      loading: !video || video.readyState < 1,
      buffering: Boolean(video && !video.paused && !video.ended && video.readyState < 3),
      seeking: Boolean(video?.seeking),
      ended: Boolean(video?.ended),
      paused: video ? video.paused : true,
      currentTime,
      hasFrame: Boolean(video && video.readyState >= 2),
    })

    return {
      playerState: derivedState,
      currentTime,
      duration,
      muted,
      volume: Math.round(volumeFloat * 100),
      playbackRate,
      playbackQuality,
      availableQualityLevels,
      videoLoadedFraction,
      ...(stateSnap.queueState.items.length > 0
        ? {
            playlist: stateSnap.queueState.items,
            playlistIndex: stateSnap.queueState.index,
          }
        : {}),
      videoData: {
        ...(stateSnap.activeVideoId ? { video_id: stateSnap.activeVideoId } : {}),
        ...(stateSnap.watch?.title ? { title: stateSnap.watch.title } : {}),
        ...(stateSnap.watch?.channel?.name ? { author: stateSnap.watch.channel.name } : {}),
      },
      ...(stateSnap.activeVideoId
        ? { videoUrl: `${embedOrigin()}/watch?v=${encodeURIComponent(stateSnap.activeVideoId)}` }
        : {}),
    }
  }, [])

  const startPlayback = useCallback(() => {
    liveControlRef.current.desiredPlaying = true
    setQueueState(prev => ({ ...prev, cued: false }))
    setStarted(true)
    const video = videoRef.current
    if (video) {
      if (video.ended || (latestRef.current.queueState.endAt !== undefined && video.currentTime >= latestRef.current.queueState.endAt)) {
        video.currentTime = latestRef.current.queueState.startAt ?? 0
      }
      void video.play().catch(() => {})
    }
  }, [])

  useEffect(() => {
    if (!config.enableJsApi) {
      bridgeRef.current = undefined
      return
    }
    const bridge = createEmbedApiBridge({
      expectedOrigin: config.origin,
      initialWidgetId: config.widgetId ?? 1,
      getInfo: readApiInfo,
      commands: {
        playVideo: () => startPlayback(),
        pauseVideo: () => {
          liveControlRef.current.desiredPlaying = false
          videoRef.current?.pause()
        },
        stopVideo: () => {
          liveControlRef.current.desiredPlaying = false
          const video = videoRef.current
          if (video) {
            video.pause()
            video.currentTime = latestRef.current.queueState.startAt ?? 0
          }
          setQueueState(prev => ({ ...prev, cued: true }))
          bridgeRef.current?.notifyStateChange(EMBED_PLAYER_STATE.CUED)
        },
        seekTo: (seconds) => {
          const clamped = Math.max(0, seconds)
          const video = videoRef.current
          if (video && video.readyState >= 1) {
            video.currentTime = clamped
          } else {
            liveControlRef.current.pendingSeek = clamped
          }
          bridgeRef.current?.notifyInfo({ currentTime: clamped })
        },
        mute: () => {
          liveControlRef.current.muted = true
          if (videoRef.current) videoRef.current.muted = true
          bridgeRef.current?.notifyInfo({ muted: true })
        },
        unMute: () => {
          liveControlRef.current.muted = false
          if (videoRef.current) videoRef.current.muted = false
          bridgeRef.current?.notifyInfo({ muted: false })
        },
        setVolume: (volume) => {
          const normalized = Math.min(1, Math.max(0, volume / 100))
          liveControlRef.current.volume = normalized
          if (videoRef.current) videoRef.current.volume = normalized
          bridgeRef.current?.notifyInfo({ volume: Math.round(normalized * 100) })
        },
        setPlaybackRate: (rate) => {
          const clamped = Math.min(4, Math.max(0.25, rate))
          liveControlRef.current.playbackRate = clamped
          const video = videoRef.current
          if (video) {
            video.defaultPlaybackRate = clamped
            video.playbackRate = clamped
          }
          bridgeRef.current?.notifyRateChange(clamped)
        },
        setPlaybackQuality: (quality) => {
          liveControlRef.current.quality = quality
          controllerRef.current?.selectQuality(quality)
          bridgeRef.current?.notifyQualityChange(quality)
        },
        setLoop: (nextLoop) => setLoop(nextLoop),
        setShuffle: (nextShuffle) => setShuffle(nextShuffle),
        nextVideo: () => latestRef.current.onNextVideo?.(),
        previousVideo: () => latestRef.current.onPreviousVideo?.(),
        playVideoAt: (index) => {
          const items = latestRef.current.queueState.items
          if (index >= 0 && index < items.length) latestRef.current.playAtQueueIndex(index)
        },
        loadVideoById: ({ videoId, startSeconds, endSeconds, suggestedQuality }) => {
          liveControlRef.current.desiredPlaying = true
          liveControlRef.current.pendingSeek = startSeconds !== undefined ? Math.max(0, startSeconds) : undefined
          if (suggestedQuality !== undefined) liveControlRef.current.quality = suggestedQuality
          setFatalError(undefined)
          setStarted(true)
          bridgeRef.current?.clearError()
          setQueueState(prev => ({
            ...prev,
            items: [videoId],
            index: 0,
            videoId,
            listId: undefined,
            startAt: startSeconds !== undefined ? Math.max(0, startSeconds) : undefined,
            endAt: endSeconds,
            cued: false,
            loadNonce: prev.loadNonce + 1,
          }))
        },
        cueVideoById: ({ videoId, startSeconds, endSeconds, suggestedQuality }) => {
          liveControlRef.current.desiredPlaying = false
          liveControlRef.current.pendingSeek = startSeconds !== undefined ? Math.max(0, startSeconds) : undefined
          if (suggestedQuality !== undefined) liveControlRef.current.quality = suggestedQuality
          setFatalError(undefined)
          setStarted(latestRef.current.config.chromeless)
          bridgeRef.current?.clearError()
          setQueueState(prev => ({
            ...prev,
            items: [videoId],
            index: 0,
            videoId,
            listId: undefined,
            startAt: startSeconds !== undefined ? Math.max(0, startSeconds) : undefined,
            endAt: endSeconds,
            cued: true,
            loadNonce: prev.loadNonce + 1,
          }))
          bridgeRef.current?.notifyStateChange(EMBED_PLAYER_STATE.CUED)
        },
        loadPlaylist: ({ list, playlist, index, startSeconds }) => {
          const items = playlist ?? []
          const safeIndex = items.length > 0 ? Math.min(items.length - 1, Math.max(0, index ?? 0)) : 0
          liveControlRef.current.desiredPlaying = true
          liveControlRef.current.pendingSeek = startSeconds !== undefined ? Math.max(0, startSeconds) : undefined
          setFatalError(undefined)
          setStarted(true)
          bridgeRef.current?.clearError()
          setQueueState(prev => ({
            ...prev,
            items,
            index: safeIndex,
            videoId: items[safeIndex],
            listId: list,
            startAt: startSeconds !== undefined ? Math.max(0, startSeconds) : undefined,
            endAt: undefined,
            cued: false,
            loadNonce: prev.loadNonce + 1,
          }))
        },
        cuePlaylist: ({ list, playlist, index, startSeconds }) => {
          const items = playlist ?? []
          const safeIndex = items.length > 0 ? Math.min(items.length - 1, Math.max(0, index ?? 0)) : 0
          liveControlRef.current.desiredPlaying = false
          liveControlRef.current.pendingSeek = startSeconds !== undefined ? Math.max(0, startSeconds) : undefined
          setFatalError(undefined)
          setStarted(latestRef.current.config.chromeless)
          bridgeRef.current?.clearError()
          setQueueState(prev => ({
            ...prev,
            items,
            index: safeIndex,
            videoId: items[safeIndex],
            listId: list,
            startAt: startSeconds !== undefined ? Math.max(0, startSeconds) : undefined,
            endAt: undefined,
            cued: true,
            loadNonce: prev.loadNonce + 1,
          }))
          bridgeRef.current?.notifyStateChange(EMBED_PLAYER_STATE.CUED)
        },
        setOption: (moduleName, option, value) => {
          if ((moduleName !== 'captions' && moduleName !== 'cc') || option !== 'track') return
          const ctrl = controllerRef.current
          if (!ctrl) return
          if (!value || (typeof value === 'object' && !Array.isArray(value) && Object.keys(value as object).length === 0)) {
            ctrl.selectCaption(undefined)
            return
          }
          if (typeof value === 'object' && !Array.isArray(value)) {
            const lang = (value as { languageCode?: unknown }).languageCode
            if (typeof lang === 'string' && lang.trim()) {
              const target = lang.trim().toLowerCase()
              const matched = ctrl.captionTracks.find(track => track.languageCode.toLowerCase() === target)
                ?? ctrl.captionTracks.find(track => track.languageCode.toLowerCase().startsWith(`${target}-`))
              if (matched) ctrl.selectCaption({ trackId: matched.id })
            }
          }
        },
      },
    })
    bridgeRef.current = bridge
    return () => {
      bridge.destroy()
      if (bridgeRef.current === bridge) bridgeRef.current = undefined
    }
  }, [config.enableJsApi, config.origin, config.widgetId, readApiInfo, startPlayback])

  useEffect(() => {
    if (!watch?.unavailableText) return
    setFatalError(watch.unavailableText)
    bridgeRef.current?.notifyError(EMBED_ERROR_CODE.NOT_FOUND)
  }, [watch?.unavailableText, config.enableJsApi])

  useEffect(() => {
    if (!missingVideo) return
    bridgeRef.current?.notifyError(EMBED_ERROR_CODE.INVALID_PARAM)
  }, [missingVideo, config.enableJsApi])

  const bindVideoElement = useCallback((video: HTMLVideoElement | null) => {
    videoRef.current = video
  }, [])

  const [videoEl, setVideoEl] = useState<HTMLVideoElement | null>(null)
  const onVideoElement = useCallback((video: HTMLVideoElement | null) => {
    bindVideoElement(video)
    setVideoEl(video)
  }, [bindVideoElement])

  useEffect(() => {
    if (!videoEl) {
      setPlayerPaused(!config.autoplay)
      return
    }
    const syncState = () => {
      if (!videoEl.paused) {
        setQueueState(prev => (prev.cued ? { ...prev, cued: false } : prev))
      }
      setPlayerPaused(videoEl.paused || videoEl.ended)
      const nextState = readApiInfo().playerState
      setCurrentState(nextState)
      bridgeRef.current?.notifyStateChange(nextState)
    }
    const onVolume = () => {
      bridgeRef.current?.notifyInfo({
        muted: videoEl.muted,
        volume: Math.round(videoEl.volume * 100),
      })
    }
    const onRate = () => {
      bridgeRef.current?.notifyRateChange(videoEl.playbackRate)
    }
    const onProgress = () => {
      bridgeRef.current?.notifyInfo()
    }
    const stateEvents = ['play', 'playing', 'pause', 'waiting', 'seeking', 'seeked', 'ended', 'loadeddata', 'loadedmetadata'] as const
    for (const ev of stateEvents) videoEl.addEventListener(ev, syncState)
    videoEl.addEventListener('volumechange', onVolume)
    videoEl.addEventListener('ratechange', onRate)
    videoEl.addEventListener('durationchange', onProgress)
    syncState()
    return () => {
      for (const ev of stateEvents) videoEl.removeEventListener(ev, syncState)
      videoEl.removeEventListener('volumechange', onVolume)
      videoEl.removeEventListener('ratechange', onRate)
      videoEl.removeEventListener('durationchange', onProgress)
    }
  }, [videoEl, readApiInfo, config.autoplay])

  const onFatalError = useCallback((code: EmbedErrorCode, message: string) => {
    setFatalError(message)
    bridgeRef.current?.notifyError(code)
  }, [])

  const onControllerReady = useCallback((handle: EmbedControllerHandle | undefined) => {
    controllerRef.current = handle
    if (handle) bridgeRef.current?.notifyInfo()
  }, [])

  const onEndReached = useCallback(() => {
    if (latestRef.current.onNextVideo) {
      latestRef.current.onNextVideo()
      return
    }
    setCurrentState(EMBED_PLAYER_STATE.ENDED)
    bridgeRef.current?.notifyStateChange(EMBED_PLAYER_STATE.ENDED)
  }, [])

  const singleVideoLoop = loop && queueState.items.length <= 1
  const posterUrl = activeVideoId && posterTier !== 'none'
    ? `https://i.ytimg.com/vi/${encodeURIComponent(activeVideoId)}/${posterTier === 'maxres' ? 'maxresdefault' : 'hqdefault'}.jpg`
    : undefined

  const titleBar = !config.chromeless && config.showTitle && activeVideoId && watchHref
    ? (
      <div className='embed-title-bar' data-embed-title-bar='true'>
        <div className='embed-title-meta'>
          <a
            className='embed-title-link'
            href={watchHref}
            target='_blank'
            rel='noopener noreferrer'
            onClick={(event: MouseEvent) => event.stopPropagation()}
          >
            {watch?.title ?? (watchFetching ? 'Loading...' : activeVideoId)}
          </a>
          {watch?.channel?.name && channelHref
            ? (
              <a
                className='embed-channel-link'
                href={channelHref}
                target='_blank'
                rel='noopener noreferrer'
                onClick={(event: MouseEvent) => event.stopPropagation()}
              >
                {watch.channel.name}
              </a>
            )
            : undefined}
        </div>
      </div>
    )
    : undefined

  return (
    <div
      css={embedStyle}
      data-embed-root='true'
      data-embed-chromeless={config.chromeless ? 'true' : 'false'}
      data-embed-video-id={activeVideoId ?? ''}
      data-embed-fit={config.fit}
      data-embed-bg={config.background}
      data-embed-color={config.color}
      data-embed-state={String(currentState)}
    >
      <div
        className='embed-frame'
        data-player-root='true'
        data-embed-paused={playerPaused ? 'true' : 'false'}
      >
        {!activeVideoId
          ? (config.chromeless
              ? undefined
              : (
                <div className='embed-status' data-embed-status='true'>
                  {playlistQueryActive && playlistFetching ? 'Loading...' : 'Video unavailable'}
                </div>
              ))
          : !started && !config.chromeless
            ? (
              <div className='embed-facade' data-embed-facade='true' onClick={startPlayback}>
                {posterUrl
                  ? (
                    <img
                      className='embed-poster'
                      src={posterUrl}
                      alt=''
                      aria-hidden='true'
                      referrerpolicy='no-referrer'
                      onLoad={(event: TargetedEvent<HTMLImageElement>) => {
                        if (posterTier === 'maxres' && event.currentTarget.naturalWidth <= 120) setPosterTier('hq')
                      }}
                      onError={() => setPosterTier(tier => tier === 'maxres' ? 'hq' : 'none')}
                    />
                  )
                  : undefined}
                {titleBar}
                <button type='button' className='embed-play' data-embed-play='true' aria-label='Play'>
                  <Play size={26} fill='currentColor' strokeWidth={0} aria-hidden='true' />
                </button>
              </div>
            )
            : fatalError && !started
              ? (config.chromeless ? undefined : <div className='embed-status' data-embed-status='true'>{fatalError}</div>)
              : (
                <>
                  {titleBar}
                  <VideoPlayer
                    key={`embed:${activeVideoId}:${queueState.loadNonce}`}
                    videoId={activeVideoId}
                    list={queueState.listId}
                    title={watch?.title ?? undefined}
                    channelName={watch?.channel?.name ?? undefined}
                    startAt={queueState.startAt}
                    defaultLoop={singleVideoLoop}
                    ambientMode={config.ambientMode}
                    annotations={config.showAnnotations}
                    segments={segments}
                    teasers={watch?.cardTeasers}
                    cardsAvatar={watch?.channelCard?.avatar}
                    onVideoElement={onVideoElement}
                    upNext={{
                      autoplay: queueState.items.length > 1 && Boolean(onNextVideo),
                      onAutoplay: () => {},
                      queued: () => queueState.items.length > 1 && Boolean(onNextVideo),
                      pick: undefined,
                      suggestions: relatedSuggestions,
                      onNext: onNextVideo,
                      onPrevious: onPreviousVideo,
                      onOpen: (target: UpNext) => {
                        const targetIndex = queueState.items.indexOf(target.id)
                        if (targetIndex >= 0) {
                          playAtQueueIndex(targetIndex)
                          return
                        }
                        if (target.id) {
                          const targetUrl = `${hostOrigin}/watch?v=${encodeURIComponent(target.id)}`
                          window.open(targetUrl, '_blank', 'noopener,noreferrer')
                        }
                      },
                    }}
                    embed={{
                      autoPlay: config.chromeless ? config.autoplay : started,
                      muted: config.mute,
                      volume: config.volume,
                      playbackRate: config.playbackRate,
                      quality: config.quality,
                      chromeless: config.chromeless,
                      showControls: config.controls,
                      disableKeyboard: config.disableKeyboard,
                      allowFullscreen: config.allowFullscreen,
                      allowPip: config.allowPip,
                      fit: config.fit,
                      background: config.background,
                      accentColor: config.color,
                      playsInline: config.playsInline,
                      ccLoadPolicy: config.ccLoadPolicy,
                      ccLangPref: config.ccLangPref,
                      hl: config.hl,
                      isolateSettings: true,
                      liveControlRef,
                      endAt: queueState.endAt,
                      onEndReached,
                      onFatalError,
                      onControllerReady,
                      watchHref: config.modestBranding ? undefined : watchHref,
                    }}
                  />
                </>
              )}
      </div>
    </div>
  )
}

export default EmbedPage
