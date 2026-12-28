import type { WatchMetaQuery } from '../generated/graphql'
import type { PlaybackRefusal } from '../frame/protocol'
import type { QueueState } from '../routes/embed'
import type { EmbedErrorCode, EmbedLiveControl } from './embed-api'
import type { EmbedConfig } from './embed-params'
import type { EmbedWords } from './embed-words'
import type { UpNext } from './up-next'
import type { EmbedControllerHandle } from './video-player'

import { useEffect, useLayoutEffect, useMemo } from 'preact/hooks'
import { useQuery } from 'urql'

import { askRefusal } from '../engine/client'
import { PlaylistViewDocument } from '../generated/graphql'
import { followRefusal } from './coming'
import { embedOrigin } from './embed-params'
import { upNextHref } from './end-screen'
import { useSponsorSegments } from './sponsorblock'
import VideoPlayer from './video-player'
import { WATCH_META_QUERY } from './watch-query'

export type EmbedPlayerProps = {
  config: EmbedConfig
  queue: QueueState
  /** Until then the player is not there, and only asks for what it will need. */
  started: boolean
  words?: EmbedWords
  refusal?: PlaybackRefusal
  refused: boolean
  loop: boolean
  watchHref?: string
  liveControlRef: { current: EmbedLiveControl }
  onNext?: () => void
  onPrevious?: () => void
  playAt: (index: number) => void
  /** Hears the videos of the list, or none at all when there is no such list. */
  onList: (listId: string, videoIds: string[]) => void
  onWords: (videoId: string, words: EmbedWords | undefined) => void
  onRefusal: (videoId: string, refusal: PlaybackRefusal | undefined) => void
  onVideoElement: (video: HTMLVideoElement | null) => void
  onControllerReady: (handle: EmbedControllerHandle | undefined) => void
  onEndReached: () => void
  onFatalError: (code: EmbedErrorCode) => void
}

type Watch = NonNullable<WatchMetaQuery['watch']>

const suggestionsFrom = (watch: Watch | undefined, ownChannelOnly: boolean): UpNext[] => {
  const ownerId = ownChannelOnly ? watch?.channel?.id : undefined
  return watch?.related.filter(item => item.id !== watch.id && !item.isShort && (!ownerId || item.channel?.id === ownerId)) ?? []
}

/** The part of an embed that plays, with all that FTube's engine knows of the video. */
export const EmbedPlayer = ({
  config, queue, started, words, refusal, refused, loop, watchHref, liveControlRef, onNext, onPrevious, playAt,
  onList, onWords, onRefusal, onVideoElement, onControllerReady, onEndReached, onFatalError,
}: EmbedPlayerProps) => {
  const { videoId, listId, items } = queue
  const [{ data: listData, fetching: listFetching }] = useQuery({
    query: PlaylistViewDocument,
    variables: { id: listId ?? '' },
    pause: !listId || Boolean(videoId),
  })
  useEffect(() => {
    if (listId && !videoId && !listFetching) onList(listId, listData?.playlist?.items.map(item => item.video.id) ?? [])
  }, [listId, videoId, listFetching, listData])

  const [{ data, fetching }] = useQuery({
    query: WATCH_META_QUERY,
    variables: { id: videoId ?? '', playlistId: listId },
    pause: !videoId,
  })
  const watch = data?.watch?.id === videoId ? data?.watch ?? undefined : undefined
  useLayoutEffect(() => {
    if (!videoId || fetching) return
    if (listId && watch?.playlist) onList(listId, watch.playlist.items.map(item => item.id))
    onWords(videoId, watch)
  }, [videoId, fetching, watch])

  // after the page's own words, so that it holds up neither them nor the picture
  useEffect(() => {
    if (started || !videoId || fetching) return
    return followRefusal(() => askRefusal(videoId), answer => onRefusal(videoId, answer))
  }, [started, videoId, fetching])

  const segments = useSponsorSegments(config.sponsorBlock && started ? videoId : undefined, config.sponsorBlock)
  const suggestions = useMemo(() => suggestionsFrom(watch, config.rel === 0), [watch, config.rel])

  if (!started || !videoId || (config.chromeless && refused)) return null
  return (
    <VideoPlayer
      key={`embed:${videoId}:${queue.loadNonce}`}
      videoId={videoId}
      list={listId}
      title={words?.title ?? undefined}
      channelName={words?.channel?.name ?? undefined}
      offer={words?.offerText}
      startAt={queue.startAt}
      defaultLoop={loop}
      ambientMode={config.ambientMode}
      annotations={config.showAnnotations}
      segments={segments}
      teasers={watch?.cardTeasers}
      cardsAvatar={watch?.channelCard?.avatar}
      onVideoElement={onVideoElement}
      upNext={{
        autoplay: items.length > 1 && Boolean(onNext),
        onAutoplay: () => {},
        queued: () => items.length > 1 && Boolean(onNext),
        pick: undefined,
        suggestions,
        onNext,
        onPrevious,
        onOpen: (target: UpNext) => {
          const index = items.indexOf(target.id)
          if (index >= 0) playAt(index)
          else if (target.id) window.open(`${embedOrigin()}${upNextHref(target)}`, '_blank', 'noopener,noreferrer')
        },
      }}
      embed={{
        autoPlay: config.chromeless ? config.autoplay : started,
        muted: config.mute,
        volume: config.volume,
        playbackRate: config.playbackRate,
        quality: config.quality,
        preferHighQuality: config.preferHighQuality,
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
        endAt: queue.endAt,
        onEndReached,
        onFatalError,
        refusal,
        onControllerReady,
        watchHref: config.modestBranding ? undefined : watchHref,
      }}
    />
  )
}
