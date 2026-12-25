import type shaka from 'shaka-player/dist/shaka-player.dash-es2021'
import type { PlaybackFormat } from '../frame/protocol'

import { audioRepresentationId, pickAudioFormat } from '../frame/formats'

export type AudioLayoutState = {
  channels: number
  layouts: { channels: number, label: string }[]
}

type Variant = Pick<shaka.extern.Track, 'active' | 'channelsCount' | 'originalAudioId' | 'originalVideoId' | 'videoId' | 'language'>

/** A channel count alone cannot distinguish 5.1 from other arrangements of six speakers. */
const channelLabel = (count: number) => count === 1 ? 'Mono' : count === 2 ? 'Stereo' : `${count} channels`
const validCount = (count?: number): count is number => count !== undefined && count > 0 && Number.isInteger(count)

const sameTrack = (a: PlaybackFormat, b: PlaybackFormat) =>
  a.audioTrackId === b.audioTrackId && Boolean(a.isDrc) === Boolean(b.isDrc)
  && (Boolean(a.audioTrackId) || (a.language === b.language && a.audioTrackName === b.audioTrackName))

/** Match playable DASH variants to unambiguous SABR keys, preserving the active video representation. */
export const indexAudioLayouts = (formats: readonly PlaybackFormat[]) => {
  const byId = new Map<string, PlaybackFormat | undefined>()
  const counts = new Map<string, number>()
  let multiple = false
  for (const format of formats) {
    const id = audioRepresentationId(format)
    if (byId.has(id) && byId.get(id)?.key !== format.key) byId.set(id, undefined)
    else byId.set(id, format)
    if (validCount(format.audioChannels)) {
      const track = `${format.audioTrackId ?? format.language ?? ''}|${Boolean(format.isDrc)}`
      if (counts.has(track) && counts.get(track) !== format.audioChannels) multiple = true
      counts.set(track, format.audioChannels)
    }
  }

  const read = <Track extends Variant>(variants: readonly Track[], requestedTrack?: PlaybackFormat) => {
    const [active, duplicate] = variants.filter(variant => variant.active)
    const current = active?.originalAudioId && byId.get(active.originalAudioId)
    if (!active || duplicate || !current) return
    const track = requestedTrack ?? current
    const choices = new Map<number, { format: PlaybackFormat, variant: Track }>()
    for (const variant of variants) {
      const sameVideo = active.videoId != null
        ? variant.videoId === active.videoId
        : variant.originalVideoId === active.originalVideoId
      if (!sameVideo || !variant.originalAudioId) continue
      const format = byId.get(variant.originalAudioId)
      const count = format?.audioChannels
      if (!format || !validCount(count) || count !== variant.channelsCount) continue
      if (!sameTrack(format, track) || (!track.audioTrackId && active.language !== variant.language)) continue
      const previous = choices.get(count)
      if (!previous || variant.active || (!previous.variant.active && pickAudioFormat([previous.format, format]) === format)) {
        choices.set(count, { format, variant })
      }
    }
    const channels = current.audioChannels
    const state: AudioLayoutState | undefined = channels && choices.get(channels)?.variant.active && choices.size > 1
      ? { channels, layouts: [...choices.keys()].sort((a, b) => a - b).map(count => ({ channels: count, label: channelLabel(count) })) }
      : undefined
    return { current, choices, state }
  }

  return { multiple, read }
}

/**
 * Shaka's global codec preference discards other audio codecs from the manifest. Apply it only
 * within each adaptation set so a stereo Opus opening doesn't remove an AAC surround option.
 */
export const retainAudioCodecs = (player: shaka.Player) => {
  const { preferredAudioCodecs, adaptationSetCriteriaFactory } = player.getConfiguration()
  const factory: shaka.extern.AdaptationSetCriteria.Factory = () => {
    const criteria = adaptationSetCriteriaFactory()
    return {
      configure: config => criteria.configure({ ...config, preferredAudioCodecs }),
      create: variants => {
        // Shaka normally lets ABR mix mono and stereo. Keep an explicit count whenever the
        // selected track still offers it, otherwise let Shaka choose its normal fallback.
        const config = criteria.getConfiguration()
        if (!config?.channelCount) return criteria.create(variants)
        const exact = variants.filter(({ audio }) => audio?.channelsCount === config.channelCount
          && audio.language === config.language && (audio.label ?? '') === config.audioLabel
          && (audio.roles[0] ?? '') === config.role)
        return criteria.create(exact.length ? exact : variants)
      },
      getConfiguration: () => criteria.getConfiguration(),
      getLastAdaptationSet: () => criteria.getLastAdaptationSet(),
    }
  }
  player.configure({ preferredAudioCodecs: [], adaptationSetCriteriaFactory: factory })
}
