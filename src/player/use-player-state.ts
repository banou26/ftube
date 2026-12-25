import type shaka from 'shaka-player/dist/shaka-player.dash-es2021'

import type { SeekWindow } from './seek-window'

import { useEffect, useState } from 'preact/hooks'

import { volumeOf } from './volume'

export type PlayerState = {
  paused: boolean
  ended: boolean
  currentTime: number
  duration: number
  buffered: number
  volume: number
  muted: boolean
  playbackRate: number
  buffering: boolean
  seeking: boolean
  videoWidth?: number
  videoHeight?: number
  videoFps?: number
  videoTrackId?: string
  // a live stream's DVR window, in the same presentation time as currentTime
  liveWindow?: SeekWindow
}

const EMPTY: PlayerState = {
  paused: true,
  ended: false,
  currentTime: 0,
  duration: 0,
  buffered: 0,
  volume: 1,
  muted: false,
  playbackRate: 1,
  buffering: false,
  seeking: false,
  videoWidth: 0,
  videoHeight: 0,
  videoFps: 0,
  videoTrackId: undefined,
}

const BUFFER_RANGE_SLACK = 0.5
export const PLAY_SYNC_INTERVAL_MS = 200

export const shallowEqualPlayerState = (a: PlayerState, b: PlayerState): boolean =>
  a.paused === b.paused
  && a.ended === b.ended
  && a.currentTime === b.currentTime
  && a.duration === b.duration
  && a.buffered === b.buffered
  && a.volume === b.volume
  && a.muted === b.muted
  && a.playbackRate === b.playbackRate
  && a.buffering === b.buffering
  && a.seeking === b.seeking
  && a.videoWidth === b.videoWidth
  && a.videoHeight === b.videoHeight
  && a.videoFps === b.videoFps
  && a.videoTrackId === b.videoTrackId
  && a.liveWindow?.start === b.liveWindow?.start
  && a.liveWindow?.end === b.liveWindow?.end

/**
 * Returns the buffered end time covering `currentTime` so seeking back inside a
 * live DVR window does not paint stale live-edge buffer across the seek bar.
 */
export const bufferedAhead = (
  ranges: Pick<TimeRanges, 'length' | 'start' | 'end'>,
  currentTime: number,
): number => {
  for (let index = 0; index < ranges.length; index += 1) {
    if (ranges.start(index) <= currentTime + BUFFER_RANGE_SLACK && ranges.end(index) >= currentTime - BUFFER_RANGE_SLACK) {
      return ranges.end(index)
    }
  }
  return Math.max(0, currentTime)
}

const read = (
  video: HTMLVideoElement,
  player: shaka.Player | undefined,
  buffering: boolean,
  variant: { width: number, height: number, fps: number, trackId?: string },
  preferVariant: boolean,
): PlayerState => ({
  paused: video.paused,
  ended: video.ended,
  currentTime: video.currentTime,
  duration: Number.isFinite(video.duration) ? video.duration : 0,
  buffered: bufferedAhead(video.buffered, video.currentTime),
  volume: volumeOf(video),
  muted: video.muted,
  playbackRate: video.playbackRate,
  buffering,
  seeking: video.seeking,
  videoWidth: preferVariant && variant.width > 0
    ? variant.width
    : (video.videoWidth > 0 ? video.videoWidth : variant.width),
  videoHeight: preferVariant && variant.height > 0
    ? variant.height
    : (video.videoHeight > 0 ? video.videoHeight : variant.height),
  videoFps: variant.fps > 0 ? variant.fps : undefined,
  videoTrackId: variant.trackId,
  liveWindow: player?.isLive() ? player.seekRange() : undefined,
})

// timeupdate fires about four times a second, too coarse to track the playhead smoothly
export const usePlayerState = (video: HTMLVideoElement | null, player: shaka.Player | undefined) => {
  const [state, setState] = useState<PlayerState>(EMPTY)

  useEffect(() => {
    if (!video) return
    let buffering = false
    let variant: { width: number, height: number, fps: number, trackId?: string } = { width: 0, height: 0, fps: 0, trackId: undefined }
    let preferVariant = false
    let frame = 0
    let running = true
    let lastSyncAt = Number.NEGATIVE_INFINITY

    const readVariant = () => {
      const active = player?.getVariantTracks?.().find((track) => track.active)
      return {
        width: active?.width ?? 0,
        height: active?.height ?? 0,
        fps: active?.frameRate ?? 0,
        trackId: active?.originalVideoId ?? undefined,
      }
    }
    variant = readVariant()

    const sync = () => {
      lastSyncAt = performance.now()
      const next = read(video, player, buffering, variant, preferVariant)
      setState(previous => shallowEqualPlayerState(previous, next) ? previous : next)
    }

    const shouldPoll = () => !video.paused || video.seeking || Boolean(player?.isLive())

    const schedule = () => {
      if (!running) return
      if (!shouldPoll()) {
        if (frame !== 0) {
          cancelAnimationFrame(frame)
          frame = 0
        }
        return
      }
      if (frame !== 0) return
      frame = requestAnimationFrame(tick)
    }

    const tick = () => {
      const now = performance.now()
      frame = 0
      if (!running) return
      if (video.seeking) {
        sync()
      } else if (!video.paused) {
        if (now - lastSyncAt >= PLAY_SYNC_INTERVAL_MS) sync()
      // a paused live stream's edge moves on at a second per second, so its window is read once a second
      } else if (player?.isLive() && now - lastSyncAt >= 1_000) {
        sync()
      }
      schedule()
    }

    const onMediaSync = () => {
      sync()
      schedule()
    }

    const onBuffering = (event: Event) => {
      buffering = Boolean((event as Event & { buffering?: boolean }).buffering)
      onMediaSync()
    }
    const onAdaptation = () => {
      variant = readVariant()
      onMediaSync()
    }
    const onVariantChanged = () => {
      const next = readVariant()
      preferVariant = next.height > 0 && next.height !== variant.height && next.height !== video.videoHeight
      variant = next
      onMediaSync()
    }
    const onResize = () => {
      if (video.videoHeight > 0) preferVariant = false
      onMediaSync()
    }
    const onEmptied = () => {
      preferVariant = false
      variant = readVariant()
      onMediaSync()
    }

    const events = ['play', 'pause', 'ended', 'seeking', 'seeked', 'volumechange', 'ratechange', 'durationchange', 'loadedmetadata', 'progress', 'timeupdate']
    for (const event of events) video.addEventListener(event, onMediaSync)
    video.addEventListener('resize', onResize)
    video.addEventListener('emptied', onEmptied)
    player?.addEventListener('buffering', onBuffering)
    player?.addEventListener('adaptation', onAdaptation)
    player?.addEventListener('variantchanged', onVariantChanged)
    onMediaSync()

    return () => {
      running = false
      cancelAnimationFrame(frame)
      for (const event of events) video.removeEventListener(event, onMediaSync)
      video.removeEventListener('resize', onResize)
      video.removeEventListener('emptied', onEmptied)
      player?.removeEventListener('buffering', onBuffering)
      player?.removeEventListener('adaptation', onAdaptation)
      player?.removeEventListener('variantchanged', onVariantChanged)
    }
  }, [video, player])

  return state
}
