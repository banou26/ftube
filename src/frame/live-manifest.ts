import type { PlaybackFormat } from './protocol'

import { audioManifestLabel, audioManifestRole, audioRepresentationId } from './formats'
import { codecsOf } from './protocol'

/* segments are addressed by SEQUENCE, not by byte range, and sequence maps onto time on a fixed grid (rFZHOHl-L8A,
   measured 2026-11-11: startMs = sequence * 5000 - 16867, within 15 ms). The timeline ends with segments that have
   ALREADY ARRIVED, at the times their media headers give, and the server's DVR window before them is laid on that grid. */

const seconds = (value: number) => `PT${(value / 1_000).toFixed(3)}S`

const escapeAttribute = (value: string) =>
  value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

const containerOf = (mimeType: string) => mimeType.split(';')[0] ?? 'video/mp4'

export type LiveSegment = {
  sequenceNumber: number
  startMs: number
  durationMs: number
}

// `$Number$` must equal the SABR sequence number, and under a SegmentTimeline it is positional (startNumber, then +1 per S entry), so the run has to be consecutive
export const contiguousTail = (segments: LiveSegment[]) => {
  const ordered = [...segments].sort((a, b) => a.sequenceNumber - b.sequenceNumber)
  let start = ordered.length - 1
  while (start > 0 && ordered[start - 1]!.sequenceNumber === ordered[start]!.sequenceNumber - 1) start -= 1
  return ordered.slice(Math.max(0, start))
}

// the timeline's S entries: one per delivered segment, after one repeated entry for the window's earlier segments
type Timeline = { startNumber: number, entries: string }

// the app's request filter adds the session, generation and start time on the way out, and forwards `n` back as the sequence the session must resolve
const segmentTemplate = (format: PlaybackFormat, track: 'audio' | 'video', { startNumber, entries }: Timeline) => {
  const uri = escapeAttribute(`sabr://${track}?key=${encodeURIComponent(format.key)}`)
  return `<SegmentTemplate timescale="1000" startNumber="${startNumber}" `
    + `initialization="${uri}" media="${uri}&amp;n=$Number$">`
    + `<SegmentTimeline>${entries}</SegmentTimeline>`
    + '</SegmentTemplate>'
}

const groupAdaptationSets = (
  formats: PlaybackFormat[],
  track: 'audio' | 'video',
  groupKeyOf: (format: PlaybackFormat) => string,
  renderGroup: (group: PlaybackFormat[], container: string, index: number) => string,
) => {
  const groups = new Map<string, { container: string, formats: PlaybackFormat[] }>()
  for (const format of formats) {
    const container = containerOf(format.mimeType)
    const key = groupKeyOf(format)
    const existing = groups.get(key)
    if (existing) existing.formats.push(format)
    else groups.set(key, { container, formats: [format] })
  }
  return [...groups.values()]
    .map(({ container, formats: group }, index) => renderGroup(group, container, index))
    .join('')
}

const representationAttrs = (format: PlaybackFormat, track: 'audio' | 'video', id: string) => {
  const codecs = escapeAttribute(codecsOf(format.mimeType))
  const size = track === 'video' && format.width && format.height
    ? ` width="${format.width}" height="${format.height}"`
    : ''
  const fps = track === 'video' && typeof format.fps === 'number' && Number.isFinite(format.fps) && format.fps > 0
    ? ` frameRate="${format.fps}"`
    : ''
  return `id="${escapeAttribute(id)}" codecs="${codecs}" bandwidth="${format.bitrate}"${size}${fps}`
}

const audioChannelTag = (format: PlaybackFormat, track: 'audio' | 'video') =>
  track === 'audio'
    ? `<AudioChannelConfiguration schemeIdUri="urn:mpeg:dash:23003:3:audio_channel_configuration:2011" value="${format.audioChannels ?? 2}"/>`
    : ''

const representation = (format: PlaybackFormat, track: 'audio' | 'video', timeline: Timeline) =>
  `<Representation ${representationAttrs(format, track, format.key)}>`
  + `${audioChannelTag(format, track)}${segmentTemplate(format, track, timeline)}</Representation>`

// one AdaptationSet PER CONTAINER, not one per track: DASH does not allow mixing containers inside an AdaptationSet
const adaptationSets = (formats: PlaybackFormat[], track: 'audio' | 'video', timeline: Timeline) =>
  groupAdaptationSets(formats, track, (format) => containerOf(format.mimeType), (group, container, index) =>
    `<AdaptationSet id="${track}-${index}" contentType="${track}" mimeType="${escapeAttribute(container)}" `
    + 'segmentAlignment="true" startWithSAP="1">'
    + group.map((format) => representation(format, track, timeline)).join('')
    + '</AdaptationSet>')

export type VodManifestInput = {
  videoFormats: PlaybackFormat[]
  audioFormats: PlaybackFormat[]
  durationMs: number
  targetMs?: number
}

type Addressing = (format: PlaybackFormat, track: 'audio' | 'video', targetMs: number) => string

const addressOf = (format: PlaybackFormat, track: 'audio' | 'video') =>
  escapeAttribute(`sabr://${track}?key=${encodeURIComponent(format.key)}`)

// post-live DVR streams, whose formats lack byte ranges
const bySequence: Addressing = (format, track, targetMs) => {
  const uri = addressOf(format, track)
  return `<SegmentTemplate timescale="1000" duration="${targetMs}" startNumber="0" `
    + `initialization="${uri}" media="${uri}&amp;seg=$Number$"/>`
}

const rangeText = ({ start, end }: { start: number, end: number }) => `${start}-${end}`

/** For formats whose whole file is at hand, with its index at `indexRange`. */
export const byRange: Addressing = (format, track) =>
  `<BaseURL>${addressOf(format, track)}</BaseURL><SegmentBase indexRange="${rangeText(format.indexRange!)}">`
  + `<Initialization range="${rangeText(format.initRange!)}"/></SegmentBase>`

/** Static DASH MPD of a finished video, whose segments are asked for as `address` says. */
export const buildVodManifest = (
  { videoFormats, audioFormats, durationMs, targetMs = 5_000 }: VodManifestInput,
  address: Addressing = bySequence,
) => {
  const safeTargetMs = Number.isFinite(targetMs) && targetMs > 0 ? Math.round(targetMs) : 5_000
  const safeDurationMs = Number.isFinite(durationMs) && durationMs > 0 ? durationMs : safeTargetMs
  const hasAnyDrc = audioFormats.some((format) => Boolean(format.isDrc))
  const videoSets = groupAdaptationSets(
    videoFormats,
    'video',
    (format) => containerOf(format.mimeType),
    (group, container, index) =>
      `<AdaptationSet id="video-${index}" contentType="video" mimeType="${escapeAttribute(container)}" segmentAlignment="true" startWithSAP="1">`
      + group.map((format) =>
        `<Representation ${representationAttrs(format, 'video', format.key)}>`
        + `${address(format, 'video', format.targetDurationMs ?? safeTargetMs)}</Representation>`,
      ).join('')
      + '</AdaptationSet>',
  )
  const audioSets = groupAdaptationSets(
    audioFormats,
    'audio',
    (format) => `${containerOf(format.mimeType)}|${format.audioTrackId ?? ''}|${Boolean(format.isDrc)}`,
    (group, container, index) => {
      const first = group[0]!
      const lang = first.language ? ` lang="${escapeAttribute(first.language)}"` : ''
      const role = audioManifestRole(first, hasAnyDrc)
      const label = audioManifestLabel(first, hasAnyDrc)
      const roleTag = role ? `<Role schemeIdUri="urn:mpeg:dash:role:2011" value="${escapeAttribute(role)}"/>` : ''
      const labelTag = label ? `<Label id="${videoFormats.length + index}">${escapeAttribute(label)}</Label>` : ''
      return `<AdaptationSet id="audio-${index}" contentType="audio" mimeType="${escapeAttribute(container)}"${lang} segmentAlignment="true" startWithSAP="1">`
        + `${roleTag}${labelTag}`
        + group.map((format) =>
          `<Representation ${representationAttrs(format, 'audio', audioRepresentationId(format))}>`
          + `${audioChannelTag(format, 'audio')}${address(format, 'audio', format.targetDurationMs ?? safeTargetMs)}</Representation>`,
        ).join('')
        + '</AdaptationSet>'
    },
  )
  return '<?xml version="1.0" encoding="utf-8"?>'
    + '<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" '
    + 'profiles="urn:mpeg:dash:profile:isoff-live:2011" type="static" '
    + `mediaPresentationDuration="${seconds(safeDurationMs)}" `
    + `minBufferTime="${seconds(safeTargetMs)}">`
    + `<Period id="0" start="PT0S">${audioSets}${videoSets}</Period></MPD>`
}

export type LiveManifestInput = {
  videoFormats: PlaybackFormat[]
  audioFormats: PlaybackFormat[]
  targetMs: number
  segments: LiveSegment[]
  nowMs: number
  anchorMs?: number
  // where the server's DVR window starts (LIVE_METADATA), which the timeline reaches back to
  windowStartMs?: number
}

// availabilityStartTime is held FIXED across refreshes and only ever moves EARLIER: later would drop the newest delivered segment out of availability
export const liveAnchor = (previousMs: number | undefined, nowMs: number, endMs: number) =>
  Math.min(previousMs ?? Infinity, nowMs - endMs)

export const timelineEndMs = (segments: LiveSegment[]) => {
  const last = contiguousTail(segments).at(-1)
  return last && last.startMs + last.durationMs
}

/** How many of the window's segments come before the first delivered one, whole segments from the window's start. */
export const earlierSegments = (firstStartMs: number, targetMs: number, windowStartMs: number | undefined) =>
  windowStartMs === undefined ? 0 : Math.max(0, Math.floor((firstStartMs - windowStartMs) / targetMs))

export const buildLiveManifest = (
  { videoFormats, audioFormats, targetMs, segments, nowMs, anchorMs, windowStartMs }: LiveManifestInput,
) => {
  const delivered = contiguousTail(segments)
  if (!delivered.length) throw new Error('youtube: live manifest needs at least one delivered segment')
  const first = delivered[0]!
  const last = delivered[delivered.length - 1]!
  const endMs = last.startMs + last.durationMs
  const deliveredMs = endMs - first.startMs
  const earlier = earlierSegments(first.startMs, targetMs, windowStartMs)
  const timelineStartMs = first.startMs - earlier * targetMs
  const timeline = {
    startNumber: first.sequenceNumber - earlier,
    entries: (earlier ? `<S t="${timelineStartMs}" d="${targetMs}" r="${earlier - 1}"/>` : '')
      + delivered.map((segment) => `<S t="${segment.startMs}" d="${segment.durationMs}"/>`).join(''),
  }

  // presentation time IS media time: an S entry's `t` is the stream's own clock, which is also the `startMs` the SABR session reports
  const anchor = liveAnchor(anchorMs, nowMs, endMs)
  const availabilityStart = new Date(anchor).toISOString()
  const publishTime = new Date(nowMs).toISOString()

  // to where the stream is by now, which is not loaded while the player is paused
  const shiftDepth = Math.max(nowMs - anchor - timelineStartMs, targetMs)

  // Shaka keeps the first manifest's delay for the whole session (shaka-player 4.16, outside low-latency mode), and a live
  // open lists 1 to 3 segments, so the live start is the first listed segment and the buffer grows from there
  const presentationDelay = Math.min(targetMs * 3, deliveredMs)

  const updatePeriod = Math.max(1_000, Math.round(targetMs / 2))

  return '<?xml version="1.0" encoding="utf-8"?>'
    + '<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" '
    + 'profiles="urn:mpeg:dash:profile:isoff-live:2011" type="dynamic" '
    + `availabilityStartTime="${availabilityStart}" publishTime="${publishTime}" `
    + `minimumUpdatePeriod="${seconds(updatePeriod)}" timeShiftBufferDepth="${seconds(shiftDepth)}" `
    + `minBufferTime="${seconds(targetMs)}" suggestedPresentationDelay="${seconds(presentationDelay)}">`
    + '<Period id="0" start="PT0S">'
    + adaptationSets(videoFormats, 'video', timeline)
    + adaptationSets(audioFormats, 'audio', timeline)
    + '</Period></MPD>'
}
