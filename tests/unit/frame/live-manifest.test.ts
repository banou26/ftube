import { describe, expect, it } from 'vite-plus/test'

import { buildLiveManifest, buildVodManifest, byRange, contiguousTail, earlierSegments, liveAnchor, timelineEndMs } from '../../../src/frame/live-manifest'

const video = (key: string, mimeType: string, height: number) => ({
  key,
  itag: 1,
  mimeType,
  bitrate: 100_000,
  width: Math.round((height * 16) / 9),
  height,
})

const audio = (key: string, mimeType: string) => ({
  key,
  itag: 2,
  mimeType,
  bitrate: 50_000,
})

const delivered = (sequence: number, count: number, durationMs = 5_000) =>
  Array.from({ length: count }, (_, index) => {
    const sequenceNumber = sequence - count + 1 + index
    return { sequenceNumber, startMs: sequenceNumber * durationMs, durationMs }
  })

const build = (overrides: Partial<Parameters<typeof buildLiveManifest>[0]> = {}) =>
  buildLiveManifest({
    videoFormats: [video('v1', 'video/mp4; codecs="avc1.4d401f"', 720)],
    audioFormats: [audio('a1', 'audio/mp4; codecs="mp4a.40.2"')],
    targetMs: 5_000,
    segments: delivered(4_717, 4),
    nowMs: Date.UTC(2026, 6, 28, 12, 0, 0),
    ...overrides,
  })

describe('live manifest', () => {
  it('groups representations by container rather than by track', () => {
    // one AdaptationSet per TRACK advertises the vp9 track as mp4, and MSE then opens an mp4 source buffer for webm bytes: black frame forever, no error
    const manifest = build({
      videoFormats: [
        video('v1', 'video/mp4; codecs="avc1.4d401f"', 720),
        video('v2', 'video/webm; codecs="vp9"', 360),
      ],
    })
    const sets = [...manifest.matchAll(/<AdaptationSet[^>]*mimeType="([^"]+)"/g)].map((match) => match[1])
    expect(sets).toEqual(['video/mp4', 'video/webm', 'audio/mp4'])
    const webm = manifest.slice(manifest.indexOf('video/webm'))
    expect(webm).toContain('id="v2"')
    expect(webm).not.toContain('id="v1"')
  })

  it('describes only segments that were actually delivered', () => {
    // a segment past the newest one delivered may not exist yet
    const manifest = build({ segments: delivered(4_717, 3) })
    const entries = [...manifest.matchAll(/<S t="(\d+)" d="(\d+)"\/>/g)].map((match) => match[1])
    expect(entries).toEqual(['23575000', '23580000', '23585000', '23575000', '23580000', '23585000'])
    expect(manifest).not.toContain('t="23590000"')
  })

  it('numbers segments by their SABR sequence', () => {
    const manifest = build({ segments: delivered(4_717, 3) })
    expect(manifest).toContain('startNumber="4715"')
    expect(manifest).toContain('media="sabr://video?key=v1&amp;n=$Number$"')
    expect(manifest).toContain('initialization="sabr://video?key=v1"')
  })

  it('drops history rather than shifting every later address', () => {
    // under a SegmentTimeline the number is positional (startNumber, then +1 per S entry), so the run has to be consecutive
    const gapped = [...delivered(100, 2), ...delivered(105, 3)]
    expect(contiguousTail(gapped).map((segment) => segment.sequenceNumber)).toEqual([103, 104, 105])
    const manifest = build({ segments: gapped })
    expect(manifest).toContain('startNumber="103"')
    expect([...manifest.matchAll(/<S /g)]).toHaveLength(6)
  })

  it('anchors the presentation so now is the end of the newest segment', () => {
    const manifest = build({ segments: delivered(4_717, 4) })
    expect(manifest).toContain('type="dynamic"')
    expect(manifest).toContain('availabilityStartTime="2026-07-28T05:26:50.000Z"')
  })

  it('advertises only the delivered run while the server has named no window', () => {
    expect(build({ segments: delivered(4_717, 4) })).toContain('timeShiftBufferDepth="PT20.000S"')
  })

  it('reaches back to the start of the server\'s DVR window, on the grid of the delivered segments', () => {
    // segment n starts at n * 5000 - 16867 on rFZHOHl-L8A, and the window starts between two of them
    const segments = delivered(1_440_816, 4).map((segment) => ({ ...segment, startMs: segment.startMs - 16_867 }))
    const manifest = build({ segments, windowStartMs: segments[0]!.startMs - 8_636 * 5_000 - 1_234.5 })
    expect(manifest).toContain('startNumber="1432177"')
    const entries = [...manifest.matchAll(/<S [^>]*\/>/g)].map((match) => match[0]).slice(0, 5)
    expect(entries).toEqual([
      `<S t="${segments[0]!.startMs - 8_636 * 5_000}" d="5000" r="8635"/>`,
      ...segments.map((segment) => `<S t="${segment.startMs}" d="5000"/>`),
    ])
    // the 12 h youtube.com's bar spans on this stream
    expect(manifest).toContain('timeShiftBufferDepth="PT43200.000S"')
    // and still opens behind the newest delivered segment, not anywhere in the window
    expect(manifest).toContain('suggestedPresentationDelay="PT15.000S"')
    const [first] = segments
    expect(build({ segments: [first!], windowStartMs: first!.startMs - 8_636 * 5_000 })).toContain('suggestedPresentationDelay="PT5.000S"')
  })

  it('reaches as far back from where the stream is by now, though nothing more of it came while the player was paused', () => {
    const segments = delivered(4_717, 4)
    const [nowMs, windowStartMs] = [Date.UTC(2026, 6, 28, 12, 0, 0), segments[0]!.startMs - 1_000_000]
    const pausedAt = liveAnchor(undefined, nowMs, timelineEndMs(segments)!)
    expect(build({ segments, windowStartMs })).toContain('timeShiftBufferDepth="PT1020.000S"')
    expect(build({ segments, windowStartMs, nowMs: nowMs + 600_000, anchorMs: pausedAt })).toContain('timeShiftBufferDepth="PT1620.000S"')
  })

  it('counts the window\'s whole segments before the first delivered one', () => {
    expect(earlierSegments(100_000, 5_000, 50_000)).toBe(10)
    expect(earlierSegments(100_000, 5_000, 50_001)).toBe(9)
    expect(earlierSegments(100_000, 5_000, 100_000)).toBe(0)
    // a window that starts after the delivered run, or none named
    expect(earlierSegments(100_000, 5_000, 120_000)).toBe(0)
    expect(earlierSegments(100_000, 5_000, undefined)).toBe(0)
  })

  it('starts the playhead behind the edge, never at it', () => {
    expect(build({ segments: delivered(4_717, 4) })).toContain('suggestedPresentationDelay="PT15.000S"')
    expect(build({ segments: delivered(4_717, 1) })).toContain('suggestedPresentationDelay="PT5.000S"')
  })

  it('refuses to describe a session that has delivered nothing', () => {
    expect(() => build({ segments: [] })).toThrow(/at least one delivered segment/)
    expect(timelineEndMs([])).toBeUndefined()
  })

  it('holds the anchor still across refreshes', () => {
    // availabilityStartTime is the anchor the whole presentation hangs off, and recomputing it per refresh makes Shaka answer the moving live edge with seeks
    const anchor = liveAnchor(undefined, 1_000_000, 20_000)
    expect(anchor).toBe(980_000)
    expect(liveAnchor(anchor, 1_002_500, 20_000)).toBe(980_000)
  })

  it('moves the anchor earlier when the stream outruns the clock', () => {
    expect(liveAnchor(980_000, 1_002_500, 25_000)).toBe(977_500)
  })

  it('escapes a format key that would otherwise break the XML', () => {
    const manifest = build({ videoFormats: [video('251:a&b', 'video/mp4; codecs="avc1"', 720)] })
    expect(manifest).toContain('id="251:a&amp;b"')
    expect(manifest).not.toContain('id="251:a&b"')
  })
})

describe('post-live DVR static manifest', () => {
  it('builds a static SegmentTemplate MPD grouped by container and audio track without live sequence n= params', () => {
    const manifest = buildVodManifest({
      videoFormats: [
        { ...video('313:', 'video/webm; codecs="vp9"', 2160), fps: 30, targetDurationMs: 5_000 },
        video('137:', 'video/mp4; codecs="avc1.640028"', 1080),
      ],
      audioFormats: [
        { ...audio('140:en', 'audio/mp4; codecs="mp4a.40.2"'), itag: 140, audioTrackId: 'en', audioTrackName: 'English', isOriginal: true, language: 'en', audioChannels: 2, targetDurationMs: 5_000 },
        { ...audio('140:en:drc', 'audio/mp4; codecs="mp4a.40.2"'), itag: 140, audioTrackId: 'en', audioTrackName: 'English', isOriginal: true, isDrc: true, language: 'en', audioChannels: 2, targetDurationMs: 5_000 },
      ],
      durationMs: 18_396_000,
      targetMs: 5_000,
    })
    expect(manifest).toContain('type="static"')
    expect(manifest).toContain('mediaPresentationDuration="PT18396.000S"')
    expect(manifest).toContain('id="313:"')
    expect(manifest).toContain('frameRate="30"')
    expect(manifest).toContain('id="140-en"')
    expect(manifest).toContain('id="140-en-drc"')
    expect(manifest).toContain('media="sabr://video?key=313%3A&amp;seg=$Number$"')
    expect(manifest).not.toContain('&amp;n=$Number$')
  })

  it('addresses a whole file by the ranges of its header and its index', () => {
    const manifest = buildVodManifest({
      videoFormats: [],
      audioFormats: [{ ...audio('251:', 'audio/webm; codecs="opus"'), initRange: { start: 0, end: 265 }, indexRange: { start: 266, end: 607 } }],
      durationMs: 16_000,
    }, byRange)
    expect(manifest).toContain('<BaseURL>sabr://audio?key=251%3A</BaseURL><SegmentBase indexRange="266-607"><Initialization range="0-265"/></SegmentBase>')
    expect(manifest).not.toContain('SegmentTemplate')
  })
})
