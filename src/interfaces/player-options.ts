import type { CaptionPick, CaptionTrack } from '../frame/captions'
import type { QualityOption } from '../player/quality'
import type { InterfacePlayerOptions, PlayerCommand } from './protocol'

import { formatQualityLabel, resolveQualityDisplay } from '../player/quality'
import { coerceMaxRate, toRate } from '../player/rates'
import { record } from './host'

export type PlayerOptionSource = {
  video: Pick<HTMLVideoElement, 'defaultPlaybackRate' | 'playbackRate' | 'videoHeight' | 'videoWidth'>
  captionTracks: CaptionTrack[]
  caption?: CaptionPick
  chooseCaption: (trackId?: string) => boolean
  quality?: {
    heights: number[]
    metadata: QualityOption[]
    selected: 'auto' | number
    choose: (height: 'auto' | number) => void
  }
}

// A selected item outside the page must not appear as Off or a different resolution.
const visible = <T>(items: T[], max: number, selected?: T) => {
  if (items.length <= max) return items
  const page = items.slice(0, max)
  if (selected !== undefined && !page.includes(selected)) page[max - 1] = selected
  return page
}

const tiers = ({ quality, video }: PlayerOptionSource) => {
  if (!quality) return
  const heights = quality.heights.filter(height => Number.isSafeInteger(height) && height > 0)
  if (!heights.length) return
  const selected = resolveQualityDisplay({
    heights, preference: quality.selected, qualityOptions: quality.metadata,
    playingHeight: video.videoHeight, playingWidth: video.videoWidth,
  }).selected ?? 'auto'
  return { selected, heights: visible(heights, 32, selected === 'auto' ? undefined : selected) }
}

/** A new grant gets new references even when the same recording is opened twice. */
export const createPlayerOptions = (read: () => PlayerOptionSource | null, limit: () => number) => {
  let tracks: CaptionTrack[] | undefined
  let selectedTrack: string | undefined
  let choices: { id: string, ref: string, label: string }[] = []
  const refresh = (source: PlayerOptionSource) => {
    const selected = source.caption?.trackId
    const same = tracks === source.captionTracks
    if (same && selected === selectedTrack) return
    const refs = same ? new Map(choices.map(track => [track.id, track.ref])) : undefined
    tracks = source.captionTracks
    selectedTrack = selected
    const active = tracks.find(track => track.id === selected)
    choices = visible(tracks, 64, active).map(({ id, label }) => ({
      id, ref: refs?.get(id) ?? crypto.randomUUID(), label: label.slice(0, 160),
    }))
  }

  return {
    snapshot: (): InterfacePlayerOptions | undefined => {
      const source = read()
      if (!source) return
      refresh(source)
      const options: InterfacePlayerOptions = {
        maxRate: coerceMaxRate(limit()),
        captions: {
          tracks: choices.map(({ ref, label }) => ({ ref, label })),
          selected: choices.find(track => track.id === source.caption?.trackId)?.ref ?? null,
        },
      }
      const quality = tiers(source)
      if (quality) {
        const metadata = source.quality?.metadata
        options.quality = {
          options: quality.heights.map(height => ({
            height, label: formatQualityLabel(height, metadata?.find(option => option.height === height)),
          })),
          selected: quality.selected,
        }
      }
      return options
    },
    command: (request: PlayerCommand) => {
      const source = read()
      if (!source) return 'unavailable'
      if (request.action === 'rate') {
        if (!record(request, ['player', 'action', 'rate']) || !Number.isFinite(request.rate)
          || toRate(request.rate, limit()) !== request.rate) return 'denied'
        source.video.defaultPlaybackRate = request.rate
        source.video.playbackRate = request.rate
        return 'ok'
      }
      if (request.action === 'caption') {
        if (!record(request, ['player', 'action', 'track'])) return 'denied'
        refresh(source)
        const track = choices.find(item => item.ref === request.track)
        if (!track && request.track !== null) return 'denied'
        return source.chooseCaption(track?.id) ? 'ok' : 'unavailable'
      }
      if (request.action === 'quality' && record(request, ['player', 'action', 'height']) && source.quality) {
        const quality = tiers(source)
        if (!quality || (request.height !== 'auto' && !quality.heights.includes(request.height))) return 'denied'
        source.quality.choose(request.height)
        return 'ok'
      }
      return 'denied'
    },
  }
}

export type GrantedPlayerOptions = ReturnType<typeof createPlayerOptions>
