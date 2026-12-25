import type shaka from 'shaka-player/dist/shaka-player.dash-es2021'

import { volumeText } from './volume'

export type PlayerStatRow = {
  label: string
  value: string
}

export type CollectPlayerStatsInput = {
  video: HTMLVideoElement
  videoId: string
  shakaPlayer?: Pick<shaka.Player, 'getVariantTracks' | 'getStats'>
  isLive?: boolean
  now?: Date
  devicePixelRatio?: number
}

const bufferedAheadSeconds = (video: HTMLVideoElement): number => {
  const ranges = video.buffered
  if (!ranges || ranges.length === 0) return 0
  const current = Number.isFinite(video.currentTime) ? video.currentTime : 0
  for (let i = 0; i < ranges.length; i += 1) {
    const start = ranges.start(i)
    const end = ranges.end(i)
    if (start <= current + 0.1 && end >= current) {
      return Math.max(0, end - current)
    }
  }
  return 0
}

const formatResolution = (width: number, height: number, frameRate?: number | null): string => {
  const fps = frameRate && Number.isFinite(frameRate) && frameRate > 0 ? `@${Math.round(frameRate)}` : ''
  return `${Math.round(width)}x${Math.round(height)}${fps}`
}

/** Collects live playback diagnostics for the player's Stats for nerds overlay. */
export const collectPlayerStats = ({
  video,
  videoId,
  shakaPlayer,
  isLive = false,
  now = new Date(),
  devicePixelRatio,
}: CollectPlayerStatsInput): PlayerStatRow[] => {
  const dpr = devicePixelRatio ?? video.ownerDocument?.defaultView?.devicePixelRatio ?? (typeof window !== 'undefined' ? window.devicePixelRatio : 1) ?? 1
  const playbackQuality = video.getVideoPlaybackQuality?.()
  const droppedFrames = playbackQuality?.droppedVideoFrames ?? 0
  const totalFrames = playbackQuality?.totalVideoFrames ?? 0

  const variants = shakaPlayer?.getVariantTracks?.() ?? []
  const activeVariant = variants.find((track) => track.active)
  const optimalVariant = variants
    .filter((track) => (track.width ?? 0) > 0 && (track.height ?? 0) > 0)
    .sort((a, b) => (b.width! * b.height!) - (a.width! * a.height!) || (b.frameRate ?? 0) - (a.frameRate ?? 0))[0]

  const currentWidth = activeVariant?.width ?? video.videoWidth
  const currentHeight = activeVariant?.height ?? video.videoHeight
  const currentRes = currentWidth > 0 && currentHeight > 0
    ? formatResolution(currentWidth, currentHeight, activeVariant?.frameRate)
    : undefined
  const optimalRes = optimalVariant?.width && optimalVariant?.height
    ? formatResolution(optimalVariant.width, optimalVariant.height, optimalVariant.frameRate)
    : currentRes

  const stats = shakaPlayer?.getStats?.()
  const bandwidthKbps = stats?.estimatedBandwidth && Number.isFinite(stats.estimatedBandwidth) && stats.estimatedBandwidth > 0
    ? Math.round(stats.estimatedBandwidth / 1000)
    : undefined

  const rows: PlayerStatRow[] = [
    { label: 'Video ID', value: videoId },
    {
      label: 'Viewport / Frames',
      value: `${Math.round(video.clientWidth)}x${Math.round(video.clientHeight)}*${dpr.toFixed(2)} / ${droppedFrames} dropped of ${totalFrames}`,
    },
    {
      label: 'Current / Optimal Res',
      value: currentRes && optimalRes ? `${currentRes} / ${optimalRes}` : 'Unavailable',
    },
    {
      label: 'Volume / Normalized',
      value: `${volumeText(video)}${video.muted ? ' (muted)' : ''}`,
    },
  ]

  if (activeVariant?.videoCodec || activeVariant?.audioCodec) {
    const videoPart = activeVariant.videoCodec
      ? `${activeVariant.videoCodec}${activeVariant.originalVideoId ? ` (${activeVariant.originalVideoId})` : ''}`
      : 'unknown'
    const audioPart = activeVariant.audioCodec
      ? `${activeVariant.audioCodec}${activeVariant.originalAudioId ? ` (${activeVariant.originalAudioId})` : ''}`
      : 'unknown'
    rows.push({ label: 'Codecs', value: `${videoPart} / ${audioPart}` })
  }

  if (bandwidthKbps !== undefined) {
    rows.push({ label: 'Connection Speed', value: `${bandwidthKbps} Kbps` })
  }

  rows.push({ label: 'Buffer Health', value: `${bufferedAheadSeconds(video).toFixed(2)} s` })
  rows.push({ label: 'Playback Speed', value: `${video.playbackRate}x` })

  if (isLive && stats && Number.isFinite(stats.liveLatency) && stats.liveLatency >= 0) {
    rows.push({ label: 'Live Latency', value: `${stats.liveLatency.toFixed(2)} s` })
  }

  rows.push({ label: 'Date', value: now.toUTCString() })
  return rows
}

/** Formats collected player stats lines for copying to clipboard. */
export const formatPlayerStatsText = (rows: readonly PlayerStatRow[]): string =>
  rows.map((row) => `${row.label}: ${row.value}`).join('\n')
