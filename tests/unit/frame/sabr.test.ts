import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { BinaryWriter, WireType } from '@bufbuild/protobuf/wire'
import { LiveMetadata, MediaHeader, NextRequestPolicy, PlaybackCookie, ReloadPlaybackContext, SabrContextSendingPolicy, SabrContextUpdate, SabrContextWritePolicy, SabrRedirect, StreamProtectionStatus, UMPPartId, VideoPlaybackAbrRequest } from 'googlevideo/protos'
import type { SabrSource } from '../../../src/frame/innertube'
import type { SegmentRequest } from '../../../src/frame/protocol'
import { playbackRefusal } from '../../../src/frame/protocol'
import { egressFetch } from '../../../src/frame/egress'
import { createSabrSession, createUmpFramer, createUmpSegmentCollector, inspectUmpChunks, isSabrSessionRefreshError, LIVE_HEAD_MS } from '../../../src/frame/sabr'

vi.mock('../../../src/frame/egress', () => ({ egressFetch: vi.fn() }))
vi.mock('../../../src/frame/innertube', () => ({ GVS_ORIGIN_KEY: 'gvs-origin' }))

const encodeVarInt = (value: number) => {
  if (value < 128) return [value]
  if (value < 16_384) return [(value & 0x3f) | 0x80, value >> 6]
  throw new Error('test value is too large')
}

const part = (type: number, input: Iterable<number>) => {
  const data = [...input]
  return new Uint8Array([
    ...encodeVarInt(type),
    ...encodeVarInt(data.length),
    ...data,
  ])
}

const join = (parts: Uint8Array[]) => {
  const output = new Uint8Array(parts.reduce((size, value) => size + value.byteLength, 0))
  let offset = 0
  for (const value of parts) {
    output.set(value, offset)
    offset += value.byteLength
  }
  return output
}

describe('inspectUmpChunks', () => {
  it('recognizes an end-of-track response', () => {
    expect(inspectUmpChunks([new Uint8Array([UMPPartId.END_OF_TRACK, 0])])).toEqual({
      endOfTrack: true,
      partial: false,
      partTypes: [UMPPartId.END_OF_TRACK],
    })
  })

  it('recognizes a truncated part', () => {
    expect(inspectUmpChunks([new Uint8Array([UMPPartId.MEDIA, 2, 1])])).toMatchObject({
      endOfTrack: false,
      partial: true,
      partTypes: [],
    })
  })

  it('preserves UMP parts across every network split', () => {
    const media = part(UMPPartId.MEDIA, Array.from({ length: 130 }, (_, index) => index))
    const end = part(UMPPartId.MEDIA_END, [1])
    const envelope = new Uint8Array(media.byteLength + end.byteLength)
    envelope.set(media)
    envelope.set(end, media.byteLength)

    for (let split = 1; split < envelope.byteLength; split += 1) {
      const framer = createUmpFramer()
      const frames = [
        ...framer.push(envelope.slice(0, split)),
        ...framer.push(envelope.slice(split)),
      ]
      expect(frames.map((frame) => frame.type), `split at byte ${split}`).toEqual([
        UMPPartId.MEDIA,
        UMPPartId.MEDIA_END,
      ])
      expect(framer.partial, `split at byte ${split}`).toBe(false)
    }
  })
})

describe('createUmpSegmentCollector', () => {
  it('harvests interleaved audio and video across every network split', () => {
    const audioHeader = MediaHeader.encode({
      headerId: 1,
      itag: 251,
      startMs: '0',
      durationMs: '5000',
      contentLength: '3',
    }).finish()
    const videoHeader = MediaHeader.encode({
      headerId: 2,
      itag: 399,
      startMs: '0',
      durationMs: '5005',
      contentLength: '3',
    }).finish()
    const envelope = join([
      part(UMPPartId.MEDIA_HEADER, audioHeader),
      part(UMPPartId.MEDIA_HEADER, videoHeader),
      part(UMPPartId.MEDIA, [1, 10, 11]),
      part(UMPPartId.MEDIA, [2, 20]),
      part(UMPPartId.MEDIA, [1, 12]),
      part(UMPPartId.MEDIA_END, [1]),
      part(UMPPartId.MEDIA, [2, 21, 22]),
      part(UMPPartId.MEDIA_END, [2]),
    ])

    for (let split = 1; split < envelope.byteLength; split += 1) {
      const framer = createUmpFramer()
      const collector = createUmpSegmentCollector()
      const segments = [
        ...framer.push(envelope.slice(0, split)),
        ...framer.push(envelope.slice(split)),
      ].flatMap((frame) => collector.push(frame) ?? [])

      expect(segments.map((segment) => ({
        key: segment.formatKey,
        data: [...segment.data],
      })), `split at byte ${split}`).toEqual([
        { key: '251:', data: [10, 11, 12] },
        { key: '399:', data: [20, 21, 22] },
      ])
    }
  })

  it('rejects a segment whose declared content is incomplete', () => {
    const framer = createUmpFramer()
    const collector = createUmpSegmentCollector()
    const envelope = join([
      part(UMPPartId.MEDIA_HEADER, MediaHeader.encode({
        headerId: 1,
        itag: 251,
        contentLength: '3',
      }).finish()),
      part(UMPPartId.MEDIA, [1, 10, 11]),
      part(UMPPartId.MEDIA_END, [1]),
    ])

    expect(framer.push(envelope).flatMap((frame) => collector.push(frame) ?? [])).toEqual([])
  })

  it('frames multi-byte varints split byte-by-byte and handles multi-MB streams in linear time', () => {
    const framer = createUmpFramer()
    expect(framer.partial).toBe(false)

    // 3-byte type varint (0x10_00_05 -> 1_048_581 > 16_383) and 2-byte length varint (200).
    const largeType = [0xc0 | (1_048_581 & 0x1f), (1_048_581 >> 5) & 0xff, (1_048_581 >> 13) & 0xff]
    const payload = Array.from({ length: 200 }, (_, i) => (i * 7) & 0xff)
    const byteByByteEnvelope = new Uint8Array([...largeType, ...encodeVarInt(payload.length), ...payload])

    const collected: ReturnType<typeof framer.push> = []
    for (let i = 0; i < byteByByteEnvelope.byteLength; i += 1) {
      const frames = framer.push(byteByByteEnvelope.subarray(i, i + 1))
      collected.push(...frames)
      expect(framer.partial).toBe(i < byteByByteEnvelope.byteLength - 1)
    }
    expect(collected).toHaveLength(1)
    expect(collected[0]!.type).toBe(1_048_581)
    expect([...collected[0]!.payload]).toEqual(payload)
    expect(framer.partial).toBe(false)

    // 4 MiB payload pushed across 1024 x 4 KiB chunks to catch quadratic re-concatenation.
    const bigFramer = createUmpFramer()
    const totalBytes = 4 * 1024 * 1024
    const chunkSize = 4096
    const header = new Uint8Array([
      UMPPartId.MEDIA,
      0xf0,
      totalBytes & 0xff,
      (totalBytes >> 8) & 0xff,
      (totalBytes >> 16) & 0xff,
      (totalBytes >>> 24) & 0xff,
    ])
    const body = new Uint8Array(totalBytes)
    body[0] = 0x5a
    body[totalBytes - 1] = 0xa5
    const bigEnvelope = new Uint8Array(header.byteLength + totalBytes)
    bigEnvelope.set(header, 0)
    bigEnvelope.set(body, header.byteLength)

    const startedAt = performance.now()
    const bigFrames: ReturnType<typeof bigFramer.push> = []
    for (let offset = 0; offset < bigEnvelope.byteLength; offset += chunkSize) {
      bigFrames.push(...bigFramer.push(bigEnvelope.subarray(offset, offset + chunkSize)))
    }
    const elapsedMs = performance.now() - startedAt

    expect(bigFrames).toHaveLength(1)
    expect(bigFrames[0]!.type).toBe(UMPPartId.MEDIA)
    expect(bigFrames[0]!.payload.byteLength).toBe(totalBytes)
    expect(bigFrames[0]!.payload[0]).toBe(0x5a)
    expect(bigFrames[0]!.payload[totalBytes - 1]).toBe(0xa5)
    expect(bigFramer.partial).toBe(false)
    expect(elapsedMs).toBeLessThan(1_000)
  })
})

describe('a SABR session answered with no media', () => {
  const video = { itag: 399, lastModified: '1', width: 1_920, height: 1_080, mimeType: 'video/mp4; codecs="av01.0.08M.08"', bitrate: 1, approxDurationMs: 213_000 }
  const audio = { itag: 251, lastModified: '1', mimeType: 'audio/webm; codecs="opus"', bitrate: 1, approxDurationMs: 213_000 }
  const recoverMint = vi.fn(async () => {})
  const source: SabrSource = {
    videoId: 'video-1',
    isLive: false,
    durationMs: 213_000,
    manifest: '<MPD/>',
    streamingUrl: 'https://rr1---sn-test.googlevideo.com/videoplayback?id=1',
    ustreamerConfig: 'AA==',
    formats: [video, audio],
    playbackFormats: [
      { key: '399:', itag: 399, mimeType: video.mimeType, bitrate: 1, width: 1_920, height: 1_080 },
      { key: '251:', itag: 251, mimeType: audio.mimeType, bitrate: 1 },
    ],
    storyboards: [],
    captions: [],
    translations: [],
    endScreen: [],
    clientInfo: { clientName: 1, clientVersion: '2.20261008.00.00' },
    mint: async () => 'AAAA',
    recoverMint,
  }
  const seek: SegmentRequest = {
    requestId: 'request-1',
    sessionId: 'session-1',
    generation: 1,
    track: 'video',
    kind: 'media',
    startTimeMs: 90_000,
    snapshot: { currentTimeMs: 90_000, playbackRate: 1, bandwidthEstimate: 10_000_000, viewportWidth: 1_280, viewportHeight: 720 },
  }
  const init: SegmentRequest = { ...seek, kind: 'init', range: { start: 0, end: 700 } }

  const answerWithStatus = (status: number) => vi.mocked(egressFetch).mockImplementation(async () =>
    new Response(part(UMPPartId.STREAM_PROTECTION_STATUS, StreamProtectionStatus.encode({ status }).finish())))

  // a request through every retry and its waits
  const failure = async (session: ReturnType<typeof createSabrSession>, request = seek) => {
    const outcome = session.requestSegment(request).then(() => 'played', (error: Error) => error.message)
    await vi.runAllTimersAsync()
    return outcome
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    vi.stubGlobal('MediaSource', { isTypeSupported: () => true })
    recoverMint.mockClear()
    vi.mocked(egressFetch).mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it.each([401, 403, 2, 3])('preserves the first sign-in request when prewarming is refused (%i)', async status => {
    const startupLogin = { status: 'LOGIN_REQUIRED', title: 'Sign in to watch', signIn: true, manualRetry: true, final: false }
    if (status < 100) answerWithStatus(status)
    else vi.mocked(egressFetch).mockImplementation(async () => new Response(null, { status }))
    const playbackFormats = source.playbackFormats.map(format => ({ ...format, initRange: { start: 0, end: 700 } }))
    const session = createSabrSession({ ...source, startupLogin, playbackFormats })
    session.prewarmStart()
    await vi.runAllTimersAsync()
    expect(egressFetch).toHaveBeenCalledOnce()
    for (const request of [init, seek]) {
      const error = await failure(session, request)
      expect(playbackRefusal(new Error(error))).toEqual(startupLogin)
    }
    expect(egressFetch).toHaveBeenCalledOnce()
    expect(recoverMint).not.toHaveBeenCalled()
    session.close()
  })

  it.each([
    ['a seek', seek, seek],
    ['an init', init, init],
    ['an init, then a seek', init, seek],
  ])('replaces the BotGuard session on status 2 once per stream, not on every attempt: %s', async (_, first, then) => {
    answerWithStatus(2)
    const session = createSabrSession(source)
    expect(await failure(session, first)).toBe('youtube: SABR stream status 2 after 3 attempts')
    expect(recoverMint).toHaveBeenCalledTimes(1)
    expect(await failure(session, then)).toBe('youtube: SABR stream status 2 after 3 attempts')
    expect(recoverMint).toHaveBeenCalledTimes(1)
    expect(egressFetch).toHaveBeenCalledTimes(6)
    session.close()
    const next = createSabrSession(source)
    await failure(next, first)
    expect(recoverMint).toHaveBeenCalledTimes(2)
    next.close()
  })

  it('replaces it on status 3 before every retry', async () => {
    answerWithStatus(3)
    const session = createSabrSession(source)
    expect(await failure(session)).toBe('youtube: SABR stream status 3 after 3 attempts')
    expect(recoverMint).toHaveBeenCalledTimes(2)
    await failure(session)
    expect(recoverMint).toHaveBeenCalledTimes(4)
    session.close()
  })
})

describe('a multi-track and DRC SABR session', () => {
  const video = { itag: 399, lastModified: '1', width: 1_920, height: 1_080, mimeType: 'video/mp4; codecs="av01.0.08M.08"', bitrate: 1_000_000, approxDurationMs: 213_000 }
  const audioEs = { itag: 251, lastModified: '1', xtags: 'es', mimeType: 'audio/webm; codecs="opus"', bitrate: 130_000, audioTrackId: 'es.3', isDubbed: true, approxDurationMs: 213_000 }
  const audioEnDrc = { itag: 251, lastModified: '1', xtags: 'en-drc', mimeType: 'audio/webm; codecs="opus"', bitrate: 131_000, audioTrackId: 'en-US.4', isOriginal: true, isDrc: true, approxDurationMs: 213_000 }
  const audioEn = { itag: 251, lastModified: '1', xtags: 'en', mimeType: 'audio/webm; codecs="opus"', bitrate: 130_000, audioTrackId: 'en-US.4', isOriginal: true, approxDurationMs: 213_000 }

  const multiSource: SabrSource = {
    videoId: 'video-multi',
    isLive: false,
    durationMs: 213_000,
    manifest: '<MPD/>',
    streamingUrl: 'https://rr1---sn-test.googlevideo.com/videoplayback?id=1',
    ustreamerConfig: 'AA==',
    formats: [video, audioEs, audioEnDrc, audioEn],
    playbackFormats: [
      { key: '399:', itag: 399, mimeType: video.mimeType, bitrate: 1_000_000, width: 1_920, height: 1_080 },
      { key: '251:es', itag: 251, mimeType: audioEs.mimeType, bitrate: 130_000, audioTrackId: 'es.3', audioTrackName: 'Spanish', language: 'es' },
      { key: '251:en-drc', itag: 251, mimeType: audioEnDrc.mimeType, bitrate: 131_000, audioTrackId: 'en-US.4', audioTrackName: 'English (US) original', language: 'en-US', isOriginal: true, isDrc: true },
      { key: '251:en', itag: 251, mimeType: audioEn.mimeType, bitrate: 130_000, audioTrackId: 'en-US.4', audioTrackName: 'English (US) original', language: 'en-US', isOriginal: true },
    ],
    storyboards: [],
    captions: [],
    translations: [],
    endScreen: [],
    clientInfo: { clientName: 1, clientVersion: '2.20261008.00.00' },
    mint: async () => 'AAAA',
    recoverMint: vi.fn(async () => {}),
  }

  const snapshot = { currentTimeMs: 0, playbackRate: 1, bandwidthEstimate: 10_000_000, viewportWidth: 1_280, viewportHeight: 720 }

  beforeEach(() => {
    vi.stubGlobal('MediaSource', { isTypeSupported: () => true })
    vi.mocked(egressFetch).mockReset()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('starts on the original non-DRC track by default, on a track or language asked for that the video has, and on DRC when stableVolume is enabled', () => {
    const plain = createSabrSession(multiSource, 1_080, undefined, false)
    expect(plain.audioFormat.key).toBe('251:en')
    plain.close()

    for (const [voice, key] of [
      [{ audioTrackId: 'es.3' }, '251:es'],
      [{ audioTrackId: 'fr.3' }, '251:en'],
      [{ audioLanguage: 'es-US' }, '251:es'],
      [{ audioLanguage: 'fr' }, '251:en'],
      [{ audioTrackId: 'en-US.4', audioLanguage: 'es' }, '251:en'],
    ] as const) {
      const opened = createSabrSession(multiSource, 1_080, undefined, false, undefined, undefined, voice)
      expect(opened.audioFormat.key).toBe(key)
      opened.close()
    }

    const drc = createSabrSession(multiSource, 1_080, undefined, true)
    expect(drc.audioFormat.key).toBe('251:en-drc')
    drc.close()
  })

  it('sends the active audioTrackId and drcEnabled on audio and video requests and clears stale buffer tracking on switch', async () => {
    const requests: ReturnType<typeof VideoPlaybackAbrRequest.decode>[] = []
    vi.mocked(egressFetch).mockImplementation(async (_url, init) => {
      const decoded = VideoPlaybackAbrRequest.decode(new Uint8Array(init?.body as ArrayBuffer))
      requests.push(decoded)
      const isVideo = decoded.clientAbrState?.enabledTrackTypesBitfield === 2
      const format = isVideo ? decoded.preferredVideoFormatIds[0]! : decoded.preferredAudioFormatIds[0]!
      const header = MediaHeader.encode({
        headerId: 1,
        itag: format.itag,
        xtags: format.xtags,
        formatId: format,
        sequenceNumber: 1,
        startMs: String(decoded.clientAbrState?.playerTimeMs ?? '0'),
        durationMs: '5000',
        contentLength: '3',
      }).finish()
      return new Response(join([
        part(UMPPartId.MEDIA_HEADER, header),
        part(UMPPartId.MEDIA, [1, 1, 2, 3]),
        part(UMPPartId.MEDIA_END, [1]),
      ]))
    })

    const session = createSabrSession(multiSource, 1_080, undefined, false)
    await session.requestSegment({ requestId: 'a1', sessionId: 's', generation: 0, track: 'audio', kind: 'media', formatKey: '251:en', startTimeMs: 0, snapshot })
    expect(requests[0]?.clientAbrState?.audioTrackId).toBe('en-US.4')
    expect(requests[0]?.clientAbrState?.drcEnabled).toBe(false)

    // Switch to Spanish dub: video request carries updated audioTrackId too
    session.selectAudioFormat('251:es')
    await session.requestSegment({ requestId: 'v1', sessionId: 's', generation: 0, track: 'video', kind: 'media', formatKey: '399:', startTimeMs: 5_000, snapshot })
    expect(requests[1]?.clientAbrState?.audioTrackId).toBe('es.3')
    expect(requests[1]?.clientAbrState?.drcEnabled).toBe(false)

    // Switch to DRC original: drcEnabled is true
    session.selectAudioFormat('251:en-drc')
    await session.requestSegment({ requestId: 'a2', sessionId: 's', generation: 0, track: 'audio', kind: 'media', formatKey: '251:en-drc', startTimeMs: 10_000, snapshot })
    expect(requests[2]?.clientAbrState?.audioTrackId).toBe('en-US.4')
    expect(requests[2]?.clientAbrState?.drcEnabled).toBe(true)

    // Switch back to plain original: stale bufferedRange from a1 was cleared so only the discarded video carries a bufferedRange
    session.selectAudioFormat('251:en')
    await session.requestSegment({ requestId: 'a3', sessionId: 's', generation: 0, track: 'audio', kind: 'media', formatKey: '251:en', startTimeMs: 20_000, snapshot })
    expect(requests[3]?.clientAbrState?.audioTrackId).toBe('en-US.4')
    expect(requests[3]?.clientAbrState?.drcEnabled).toBe(false)
    expect(requests[3]?.bufferedRanges.some((range) => range.formatId?.itag === 251)).toBe(false)
    session.close()
  })

  it('falls back to ManagedMediaSource when MediaSource is absent (iOS WebKit)', () => {
    vi.unstubAllGlobals()
    vi.stubGlobal('ManagedMediaSource', { isTypeSupported: (mime: string) => mime.includes('mp4') })
    const videoAvc = { itag: 137, lastModified: '1', width: 1_920, height: 1_080, mimeType: 'video/mp4; codecs="avc1.640028"', bitrate: 2_000_000, approxDurationMs: 213_000 }
    const videoVp9 = { itag: 248, lastModified: '1', width: 1_920, height: 1_080, mimeType: 'video/webm; codecs="vp9"', bitrate: 900_000, approxDurationMs: 213_000 }
    const audioAac = { itag: 140, lastModified: '1', mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 128_000, approxDurationMs: 213_000 }
    const iosSource: SabrSource = {
      ...multiSource,
      formats: [videoVp9, videoAvc, audioEn, audioAac],
      playbackFormats: [
        { key: '248:', itag: 248, mimeType: videoVp9.mimeType, bitrate: 900_000, width: 1_920, height: 1_080 },
        { key: '137:', itag: 137, mimeType: videoAvc.mimeType, bitrate: 2_000_000, width: 1_920, height: 1_080 },
        { key: '251:en', itag: 251, mimeType: audioEn.mimeType, bitrate: 130_000 },
        { key: '140:', itag: 140, mimeType: audioAac.mimeType, bitrate: 128_000 },
      ],
    }
    const session = createSabrSession(iosSource, 1_080, undefined, false)
    expect(session.videoFormat.key).toBe('137:')
    expect(session.audioFormat.key).toBe('140:')
    session.close()
  })
})

describe('live pump refresh detection and backfill buffer tracking', () => {
  const HEAD = 1_000
  const startMsOf = (sequence: number) => sequence * 5_000
  const video134 = { itag: 134, lastModified: '1', width: 640, height: 360, mimeType: 'video/mp4; codecs="avc1.4d401e"', bitrate: 1, approxDurationMs: 0 }
  const audio140 = { itag: 140, lastModified: '1', mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 1, approxDurationMs: 0 }
  const recoverMint = vi.fn(async () => {})
  const liveSource: SabrSource = {
    videoId: 'live-refresh-1',
    isLive: true,
    durationMs: 0,
    manifest: '',
    streamingUrl: 'https://rr1---sn-test.googlevideo.com/videoplayback?id=1',
    ustreamerConfig: 'AA==',
    formats: [video134, audio140],
    playbackFormats: [
      { key: '134:', itag: 134, mimeType: video134.mimeType, bitrate: 1, width: 640, height: 360, targetDurationMs: 5_000 },
      { key: '140:', itag: 140, mimeType: audio140.mimeType, bitrate: 1, targetDurationMs: 5_000 },
    ],
    storyboards: [],
    captions: [],
    translations: [],
    endScreen: [],
    clientInfo: { clientName: 1, clientVersion: '2.20261008.00.00' },
    mint: async () => 'AAAA',
    recoverMint,
  }
  const snapshot = { currentTimeMs: 0, playbackRate: 1, bandwidthEstimate: 10_000_000, viewportWidth: 1_280, viewportHeight: 720 }

  const liveMediaResponse = (sequence: number, itags: number[] = [134, 140], headSeq = Math.max(HEAD, sequence)) => {
    const parts: Uint8Array[] = [
      part(UMPPartId.LIVE_METADATA, LiveMetadata.encode({
        headSequenceNumber: String(headSeq),
        headTimeMs: String(startMsOf(headSeq)),
        minSeekableTimeTicks: String(startMsOf(headSeq - 100) * 1_000),
        minSeekableTimescale: 1_000_000,
      }).finish()),
    ]
    itags.forEach((itag, headerId) => {
      const payload = [itag & 0xff, sequence & 0xff, (sequence >> 8) & 0xff, 1]
      parts.push(part(UMPPartId.MEDIA_HEADER, MediaHeader.encode({
        headerId,
        itag,
        formatId: { itag, lastModified: '1' },
        sequenceNumber: sequence,
        startMs: String(startMsOf(sequence)),
        durationMs: '5000',
        contentLength: String(payload.length),
      }).finish()))
      parts.push(part(UMPPartId.MEDIA, [headerId, ...payload]))
      parts.push(part(UMPPartId.MEDIA_END, [headerId]))
    })
    return new Response(join(parts))
  }

  const statusResponse = (status: number) =>
    new Response(part(UMPPartId.STREAM_PROTECTION_STATUS, StreamProtectionStatus.encode({ status }).finish()))

  const cuepointListPayload = (id: string, sequence: number) => new BinaryWriter()
    .tag(1, WireType.LengthDelimited).fork()
    .tag(1, WireType.LengthDelimited).fork()
    .tag(1, WireType.Varint).int32(1)
    .tag(2, WireType.Varint).int32(1)
    .tag(3, WireType.Bit64).double(60)
    .tag(4, WireType.Bit64).double(0)
    .tag(6, WireType.LengthDelimited).string(id)
    .join()
    .tag(2, WireType.Varint).int32(2)
    .tag(3, WireType.Varint).int32(sequence)
    .tag(4, WireType.LengthDelimited).fork()
    .tag(1, WireType.Varint).int64(startMsOf(sequence) * 90)
    .tag(3, WireType.Varint).int32(90_000)
    .join()
    .join()
    .finish()

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    vi.stubGlobal('MediaSource', { isTypeSupported: () => true })
    recoverMint.mockClear()
    vi.mocked(egressFetch).mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it.each(['caller', 'session'])('ends a wait for a live segment when the %s cancels', async (who) => {
    vi.stubGlobal('navigator', { vendor: 'Apple Computer, Inc.' })
    vi.mocked(egressFetch).mockImplementation(() => new Promise(() => {}))
    const session = createSabrSession(liveSource, 360)
    const request = new AbortController()
    const progress = vi.fn()
    let failure: unknown
    const pending = session.requestSegment({
      requestId: 'waiting', sessionId: 's', generation: 0, track: 'video', kind: 'media',
      formatKey: '134:', sequenceNumber: HEAD, startTimeMs: startMsOf(HEAD), snapshot,
    }, progress, request.signal)
    void pending.catch(error => { failure = error })
    try {
      await vi.advanceTimersByTimeAsync(1)
      expect(progress).toHaveBeenCalledWith('live-wait')
      if (who === 'caller') request.abort(new Error('caller stopped'))
      else session.close()
      await vi.advanceTimersByTimeAsync(1)
      expect(failure).toMatchObject({ message: who === 'caller' ? 'caller stopped' : 'youtube: playback session closed' })
    } finally {
      session.close()
    }
  })

  it('calls onLiveRefresh after consecutive status 3 refusals without skipping liveStartMs or looping BotGuard', async () => {
    const onLiveRefresh = vi.fn()
    const onLiveMedia = vi.fn()
    let calls = 0
    vi.mocked(egressFetch).mockImplementation(async () => {
      calls += 1
      if (calls === 1) return liveMediaResponse(HEAD)
      return statusResponse(3)
    })

    const session = createSabrSession(liveSource, 360, startMsOf(HEAD), false, { onLiveMedia, onLiveRefresh })
    session.startLivePump()
    await vi.advanceTimersByTimeAsync(15_000)

    expect(onLiveMedia).toHaveBeenCalled()
    expect(recoverMint).toHaveBeenCalledTimes(1)
    expect(onLiveRefresh).toHaveBeenCalledExactlyOnceWith('SABR stream status 3')
    expect(session.liveEndMs).toBe(startMsOf(HEAD + 1))
    expect(calls).toBe(3)

    // Calling startLivePump again after a session-level refusal must not restart the dead pump
    session.startLivePump()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(calls).toBe(3)
    session.close()
  })

  it('calls onLiveRefresh immediately on reloadPlaybackContext and HTTP refresh errors', async () => {
    for (const [label, failResponse, expected, expectedStatus] of [
      [
        'reloadPlaybackContext',
        () => new Response(part(UMPPartId.RELOAD_PLAYER_RESPONSE, ReloadPlaybackContext.encode({ reloadPlaybackParams: { token: 'reload-1' } }).finish())),
        'SABR player reload requested',
        undefined,
      ],
      [
        'HTTP 503',
        () => new Response('', { status: 503 }),
        'youtube: segment returned 503',
        503,
      ],
      [
        'HTTP 403',
        () => new Response('', { status: 403 }),
        'youtube: segment returned 403',
        403,
      ],
    ] as const) {
      recoverMint.mockClear()
      const onLiveRefresh = vi.fn()
      let calls = 0
      vi.mocked(egressFetch).mockReset().mockImplementation(async () => {
        calls += 1
        if (calls === 1) return liveMediaResponse(HEAD)
        return failResponse()
      })
      const session = createSabrSession(liveSource, 360, startMsOf(HEAD), false, { onLiveRefresh })
      session.startLivePump()
      await vi.advanceTimersByTimeAsync(5_000)
      if (expectedStatus !== undefined) expect(onLiveRefresh, label).toHaveBeenCalledExactlyOnceWith(expected, expectedStatus)
      else expect(onLiveRefresh, label).toHaveBeenCalledExactlyOnceWith(expected)
      session.close()
    }
  })

  it('recovers from a single status 3 without calling onLiveRefresh and resets the counter after media', async () => {
    const onLiveRefresh = vi.fn()
    let calls = 0
    vi.mocked(egressFetch).mockImplementation(async () => {
      calls += 1
      if (calls === 1) return liveMediaResponse(HEAD, [134, 140], HEAD + 3)
      if (calls === 2) return statusResponse(3)
      if (calls === 3) return liveMediaResponse(HEAD + 1, [134, 140], HEAD + 3)
      if (calls === 4) return statusResponse(3)
      if (calls === 5) return liveMediaResponse(HEAD + 2, [134, 140], HEAD + 3)
      return new Promise(() => {})
    })

    const session = createSabrSession(liveSource, 360, startMsOf(HEAD), false, { onLiveRefresh })
    session.startLivePump()
    await vi.advanceTimersByTimeAsync(5_000)

    expect(recoverMint).toHaveBeenCalledTimes(2)
    expect(onLiveRefresh).not.toHaveBeenCalled()
    expect(session.liveSegments.map((segment) => segment.sequenceNumber)).toEqual([HEAD, HEAD + 1, HEAD + 2])
    session.close()
  })

  it('calls onLiveRefresh on a later status 2 after replacedOnStatus2 already ran', async () => {
    const onLiveRefresh = vi.fn()
    let calls = 0
    vi.mocked(egressFetch).mockImplementation(async () => {
      calls += 1
      if (calls === 1) return liveMediaResponse(HEAD, [134, 140], HEAD + 2)
      if (calls === 2) return statusResponse(2)
      if (calls === 3) return liveMediaResponse(HEAD + 1, [134, 140], HEAD + 2)
      return statusResponse(2)
    })

    const session = createSabrSession(liveSource, 360, startMsOf(HEAD), false, { onLiveRefresh })
    session.startLivePump()
    await vi.advanceTimersByTimeAsync(5_000)

    expect(recoverMint).toHaveBeenCalledTimes(1)
    expect(onLiveRefresh).toHaveBeenCalledExactlyOnceWith('SABR stream status 2')
    session.close()
  })

  it('does not call onLiveRefresh on an ad cuepoint refusal', async () => {
    const onLiveRefresh = vi.fn()
    let calls = 0
    vi.mocked(egressFetch).mockImplementation(async () => {
      calls += 1
      if (calls === 1) return liveMediaResponse(HEAD, [134, 140], HEAD + 2)
      if (calls === 2) {
        return new Response(join([
          part(UMPPartId.LIVE_METADATA, LiveMetadata.encode({
            headSequenceNumber: String(HEAD + 2),
            headTimeMs: String(startMsOf(HEAD + 2)),
            minSeekableTimeTicks: String(startMsOf(HEAD - 100) * 1_000),
            minSeekableTimescale: 1_000_000,
          }).finish()),
          part(UMPPartId.NEXT_REQUEST_POLICY, NextRequestPolicy.encode({ backoffTimeMs: 500 }).finish()),
          part(69, cuepointListPayload('cue-1', HEAD + 1)),
        ]))
      }
      if (calls === 3) return liveMediaResponse(HEAD + 1, [134, 140], HEAD + 2)
      return new Promise(() => {})
    })

    const session = createSabrSession(liveSource, 360, startMsOf(HEAD), false, { onLiveRefresh })
    session.startLivePump()
    await vi.advanceTimersByTimeAsync(10_000)

    expect(onLiveRefresh).not.toHaveBeenCalled()
    expect(session.liveSegments.map((segment) => segment.sequenceNumber)).toEqual([HEAD, HEAD + 1])
    session.close()
  })

  it('clears stale buffer tracking before backfilling a missing live segment behind newest', async () => {
    const requests: ReturnType<typeof VideoPlaybackAbrRequest.decode>[] = []
    let pumpCalls = 0
    vi.mocked(egressFetch).mockImplementation(async (_url, init) => {
      const decoded = VideoPlaybackAbrRequest.decode(new Uint8Array(init?.body as ArrayBuffer))
      requests.push(decoded)
      const isAudio = decoded.clientAbrState?.enabledTrackTypesBitfield === 1
      const playerTimeMs = Number(decoded.clientAbrState?.playerTimeMs ?? 0)
      if (!isAudio && playerTimeMs === LIVE_HEAD_MS) {
        return liveMediaResponse(HEAD - 2, [134, 140], HEAD)
      }
      if (!isAudio) {
        pumpCalls += 1
        // Simulate a missing audio segment at HEAD - 1 while video + audio land for HEAD
        if (pumpCalls === 1) return liveMediaResponse(HEAD - 1, [134], HEAD)
        if (pumpCalls === 2) return liveMediaResponse(HEAD, [134, 140], HEAD)
        return new Promise(() => {})
      }
      // Backfill request for audio HEAD - 1: reject if client still advertises a bufferedRange for audio (140)
      const staleAudioRange = decoded.bufferedRanges.some((range) => range.formatId?.itag === 140)
      if (staleAudioRange) return new Response(new Uint8Array())
      return liveMediaResponse(HEAD - 1, [140], HEAD)
    })

    const session = createSabrSession(liveSource, 360)
    await session.requestSegment({
      requestId: 'open',
      sessionId: 's',
      generation: 0,
      track: 'video',
      kind: 'media',
      formatKey: '134:',
      startTimeMs: LIVE_HEAD_MS,
      snapshot,
    })
    session.startLivePump()
    await vi.advanceTimersByTimeAsync(500)
    expect(session.liveSegments.map((segment) => segment.sequenceNumber)).toEqual([HEAD - 2, HEAD - 1, HEAD])

    // Audio has HEAD - 2 and HEAD cached (newest = HEAD), so HEAD - 1 is behind newest and must backfill cleanly
    const audioBackfill = await session.requestSegment({
      requestId: 'backfill-audio',
      sessionId: 's',
      generation: 0,
      track: 'audio',
      kind: 'media',
      formatKey: '140:',
      sequenceNumber: HEAD - 1,
      startTimeMs: startMsOf(HEAD - 1),
      snapshot,
    })
    expect(audioBackfill.sequenceNumber).toBe(HEAD - 1)
    const audioReq = requests.find((request) => request.clientAbrState?.enabledTrackTypesBitfield === 1)
    expect(audioReq).toBeDefined()
    expect(audioReq?.bufferedRanges.some((range) => range.formatId?.itag === 140)).toBe(false)
    session.close()
  })
})

describe('preview startup optimization', () => {
  const snapshot = { currentTimeMs: 0, playbackRate: 1, bandwidthEstimate: 10_000_000, viewportWidth: 640, viewportHeight: 360 }

  const initPart = (headerId: number, itag: number, bytes: Uint8Array) => join([
    part(UMPPartId.MEDIA_HEADER, MediaHeader.encode({
      headerId,
      itag,
      isInitSeg: true,
      contentLength: String(bytes.byteLength),
    }).finish()),
    part(UMPPartId.MEDIA, Uint8Array.of(headerId, ...bytes)),
    part(UMPPartId.MEDIA_END, [headerId]),
  ])

  beforeEach(() => {
    vi.stubGlobal('MediaSource', { isTypeSupported: () => true })
    vi.mocked(egressFetch).mockReset()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('prewarmStart shares a single dual-track SABR POST across both video and audio init requests', async () => {
    const videoInit = new Uint8Array(64).fill(1)
    const audioInit = new Uint8Array(48).fill(2)
    vi.mocked(egressFetch).mockImplementation(async () => new Response(join([
      initPart(1, 396, videoInit),
      initPart(2, 251, audioInit),
    ])))

    const vodSource: SabrSource = {
      videoId: 'preview-vod',
      isLive: false,
      durationMs: 120_000,
      manifest: '<MPD/>',
      streamingUrl: 'https://rr1---sn-test.googlevideo.com/videoplayback?id=1',
      ustreamerConfig: 'AA==',
      formats: [
        { itag: 396, lastModified: '1', width: 640, height: 360, mimeType: 'video/mp4; codecs="av01.0.01M.08"', bitrate: 200_000, approxDurationMs: 120_000 },
        { itag: 134, lastModified: '1', width: 640, height: 360, mimeType: 'video/mp4; codecs="avc1.4d401e"', bitrate: 500_000, approxDurationMs: 120_000 },
        { itag: 251, lastModified: '1', mimeType: 'audio/webm; codecs="opus"', bitrate: 130_000, approxDurationMs: 120_000 },
      ],
      playbackFormats: [
        { key: '134:', itag: 134, mimeType: 'video/mp4; codecs="avc1.4d401e"', bitrate: 500_000, width: 640, height: 360, initRange: { start: 0, end: 31 }, indexRange: { start: 32, end: 63 } },
        { key: '396:', itag: 396, mimeType: 'video/mp4; codecs="av01.0.01M.08"', bitrate: 200_000, width: 640, height: 360, initRange: { start: 0, end: 31 }, indexRange: { start: 32, end: 63 } },
        { key: '251:', itag: 251, mimeType: 'audio/webm; codecs="opus"', bitrate: 130_000, initRange: { start: 0, end: 23 }, indexRange: { start: 24, end: 47 } },
      ],
      storyboards: [],
      captions: [],
      translations: [],
      endScreen: [],
      clientInfo: { clientName: 1, clientVersion: '2.20261008.00.00' },
      mint: async () => 'AAAA',
      recoverMint: vi.fn(async () => {}),
    }

    const session = createSabrSession(vodSource, 360)
    expect(session.videoFormat.key).toBe('396:')
    session.prewarmStart()
    const [vInit, vIdx, aInit, aIdx] = await Promise.all([
      session.requestSegment({ requestId: 'v0', sessionId: 's', generation: 0, track: 'video', kind: 'init', formatKey: '396:', range: { start: 0, end: 31 }, startTimeMs: 0, snapshot }),
      session.requestSegment({ requestId: 'v1', sessionId: 's', generation: 0, track: 'video', kind: 'init', formatKey: '396:', range: { start: 32, end: 63 }, startTimeMs: 0, snapshot }),
      session.requestSegment({ requestId: 'a0', sessionId: 's', generation: 0, track: 'audio', kind: 'init', formatKey: '251:', range: { start: 0, end: 23 }, startTimeMs: 0, snapshot }),
      session.requestSegment({ requestId: 'a1', sessionId: 's', generation: 0, track: 'audio', kind: 'init', formatKey: '251:', range: { start: 24, end: 47 }, startTimeMs: 0, snapshot }),
    ])
    expect(vi.mocked(egressFetch)).toHaveBeenCalledTimes(1)
    expect(vInit.end ? 0 : vInit.data.byteLength).toBe(32)
    expect(vIdx.end ? 0 : vIdx.data.byteLength).toBe(32)
    expect(aInit.end ? 0 : aInit.data.byteLength).toBe(24)
    expect(aIdx.end ? 0 : aIdx.data.byteLength).toBe(24)
    session.close()
  })

  it('caps portrait videos by their short side rather than downgrading to 144p', () => {
    const portraitSource: SabrSource = {
      videoId: 'portrait',
      isLive: false,
      durationMs: 60_000,
      manifest: '<MPD/>',
      streamingUrl: 'https://rr1---sn-test.googlevideo.com/videoplayback?id=1',
      ustreamerConfig: 'AA==',
      formats: [
        { itag: 394, lastModified: '1', width: 144, height: 256, mimeType: 'video/mp4; codecs="av01.0.00M.08"', bitrate: 60_000, approxDurationMs: 60_000 },
        { itag: 396, lastModified: '1', width: 360, height: 640, mimeType: 'video/mp4; codecs="av01.0.01M.08"', bitrate: 200_000, approxDurationMs: 60_000 },
        { itag: 398, lastModified: '1', width: 720, height: 1_280, mimeType: 'video/mp4; codecs="av01.0.05M.08"', bitrate: 800_000, approxDurationMs: 60_000 },
        { itag: 251, lastModified: '1', mimeType: 'audio/webm; codecs="opus"', bitrate: 130_000, approxDurationMs: 60_000 },
      ],
      playbackFormats: [
        { key: '394:', itag: 394, mimeType: 'video/mp4; codecs="av01.0.00M.08"', bitrate: 60_000, width: 144, height: 256 },
        { key: '396:', itag: 396, mimeType: 'video/mp4; codecs="av01.0.01M.08"', bitrate: 200_000, width: 360, height: 640 },
        { key: '398:', itag: 398, mimeType: 'video/mp4; codecs="av01.0.05M.08"', bitrate: 800_000, width: 720, height: 1_280 },
        { key: '251:', itag: 251, mimeType: 'audio/webm; codecs="opus"', bitrate: 130_000 },
      ],
      storyboards: [],
      captions: [],
      translations: [],
      endScreen: [],
      clientInfo: { clientName: 1, clientVersion: '2.20261008.00.00' },
      mint: async () => 'AAAA',
      recoverMint: vi.fn(async () => {}),
    }
    const session = createSabrSession(portraitSource, 360)
    expect(session.videoFormat.key).toBe('396:')
    session.close()
  })

  it('forwards progress heartbeats to callers waiting on activeHarvest, dualInit, and skips stale t=0 harvest after a jump', async () => {
    const videoInit = new Uint8Array(64).fill(1)
    const audioInit = new Uint8Array(48).fill(2)
    const videoSeg0 = new Uint8Array([9, 8, 7, 6])

    const streamVodSource: SabrSource = {
      videoId: 'harvest-heartbeat',
      isLive: false,
      durationMs: 120_000,
      manifest: '<MPD/>',
      streamingUrl: 'https://rr1---sn-test.googlevideo.com/videoplayback?id=1',
      ustreamerConfig: 'AA==',
      formats: [
        { itag: 398, lastModified: '1', width: 1_280, height: 720, mimeType: 'video/mp4; codecs="av01.0.05M.08"', bitrate: 800_000, approxDurationMs: 120_000 },
        { itag: 251, lastModified: '1', mimeType: 'audio/webm; codecs="opus"', bitrate: 130_000, approxDurationMs: 120_000 },
      ],
      playbackFormats: [
        { key: '398:', itag: 398, mimeType: 'video/mp4; codecs="av01.0.05M.08"', bitrate: 800_000, width: 1_280, height: 720, initRange: { start: 0, end: 31 }, indexRange: { start: 32, end: 63 } },
        { key: '251:', itag: 251, mimeType: 'audio/webm; codecs="opus"', bitrate: 130_000, initRange: { start: 0, end: 23 }, indexRange: { start: 24, end: 47 } },
      ],
      storyboards: [],
      captions: [],
      translations: [],
      endScreen: [],
      clientInfo: { clientName: 1, clientVersion: '2.20261008.00.00' },
      mint: async () => 'AAAA',
      recoverMint: vi.fn(async () => {}),
    }

    let pushSecondChunk!: () => void
    let releaseTail!: () => void
    let neverEndsController!: ReadableStreamDefaultController<Uint8Array>
    let stalledHarvestCancelled = false
    vi.mocked(egressFetch)
      .mockImplementationOnce(async () => {
        const body = new ReadableStream<Uint8Array>({
          async start(controller) {
            controller.enqueue(join([
              initPart(1, 398, videoInit),
              initPart(2, 251, audioInit),
            ]))
            await new Promise<void>((resolve) => { pushSecondChunk = resolve })
            controller.enqueue(part(UMPPartId.MEDIA_HEADER, MediaHeader.encode({
              headerId: 3,
              itag: 398,
              startMs: '0',
              durationMs: '5000',
              contentLength: String(videoSeg0.byteLength),
            }).finish()))
            await new Promise<void>((resolve) => { releaseTail = resolve })
            controller.enqueue(part(UMPPartId.MEDIA, Uint8Array.of(3, ...videoSeg0)))
            controller.enqueue(part(UMPPartId.MEDIA_END, [3]))
            controller.close()
          },
        })
        return new Response(body)
      })
      .mockImplementationOnce(async () => new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          neverEndsController = controller
          controller.enqueue(initPart(5, 398, videoInit))
        },
        cancel() {
          stalledHarvestCancelled = true
        },
      })))
      .mockImplementationOnce(async () => new Response(join([
        part(UMPPartId.MEDIA_HEADER, MediaHeader.encode({
          headerId: 6,
          itag: 398,
          startMs: '30000',
          durationMs: '5000',
          contentLength: '3',
        }).finish()),
        part(UMPPartId.MEDIA, Uint8Array.of(6, 4, 5, 6)),
        part(UMPPartId.MEDIA_END, [6]),
      ])))

    const session = createSabrSession(streamVodSource, 720)
    session.prewarmStart()

    const audioInitEvents: string[] = []
    const audioInitPromise = session.requestSegment(
      { requestId: 'a-init', sessionId: 's', generation: 0, track: 'audio', kind: 'init', formatKey: '251:', range: { start: 0, end: 23 }, startTimeMs: 0, snapshot },
      (phase) => audioInitEvents.push(phase),
    )
    await vi.waitFor(() => expect(audioInitEvents).toContain('cache-wait'))
    expect((await audioInitPromise).end).toBe(false)
    expect(audioInitEvents).toContain('body')

    // Reader paused before pushing videoSeg0 MEDIA_HEADER -> activeHarvest is streaming in background
    let fakeNow = 1_000
    const nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => fakeNow)
    try {
      const videoMediaEvents: string[] = []
      const videoSegPromise = session.requestSegment(
        { requestId: 'v-0', sessionId: 's', generation: 0, track: 'video', kind: 'media', formatKey: '398:', startTimeMs: 0, snapshot },
        (phase) => videoMediaEvents.push(phase),
      )
      await vi.waitFor(() => expect(videoMediaEvents).toContain('cache-wait'))
      pushSecondChunk()
      await new Promise((resolve) => setTimeout(resolve, 0))
      fakeNow = 1_025
      releaseTail()
      const delivered0 = await videoSegPromise
      expect(videoMediaEvents).toContain('body')
      expect(delivered0.elapsedMs).toBe(25)
    } finally {
      nowSpy.mockRestore()
    }

    // Reading the same harvested segment from cache again returns elapsedMs: 0 so ABR isn't poisoned twice
    const replay0 = await session.requestSegment(
      { requestId: 'v-0-dup', sessionId: 's', generation: 0, track: 'video', kind: 'media', formatKey: '398:', startTimeMs: 0, snapshot },
    )
    expect(replay0.elapsedMs).toBe(0)

    // Jump to t=30s while a t=0 fromInit harvest would otherwise be waited on -> cancels harvest and fetches 30s directly
    const jumpedSession = createSabrSession(streamVodSource, 720)
    await jumpedSession.requestSegment({
      requestId: 'v-init-jump', sessionId: 's', generation: 0, track: 'video', kind: 'init', formatKey: '398:', range: { start: 0, end: 31 }, startTimeMs: 0, snapshot,
    })
    const jumpedSeg = await jumpedSession.requestSegment({
      requestId: 'v-jump', sessionId: 's', generation: 0, track: 'video', kind: 'media', formatKey: '398:', startTimeMs: 30_000, snapshot,
    })
    expect(stalledHarvestCancelled).toBe(true)
    expect(jumpedSeg.startMs).toBe(30_000)
    try { neverEndsController.close() } catch {}
    session.close()
    jumpedSession.close()
  })

  it('cancels an active harvest via cancelHarvest() and keeps harvested audio segments at elapsedMs 0', async () => {
    const videoInit = new Uint8Array(64).fill(1)
    const audioSeg = new Uint8Array([5, 6, 7])
    const vodSource: SabrSource = {
      videoId: 'cancel-harvest-vod',
      isLive: false,
      durationMs: 120_000,
      manifest: '<MPD/>',
      streamingUrl: 'https://rr1---sn-test.googlevideo.com/videoplayback?id=1',
      ustreamerConfig: 'AA==',
      formats: [
        { itag: 398, lastModified: '1', width: 1_280, height: 720, mimeType: 'video/mp4; codecs="av01.0.05M.08"', bitrate: 800_000, approxDurationMs: 120_000 },
        { itag: 251, lastModified: '1', mimeType: 'audio/webm; codecs="opus"', bitrate: 130_000, approxDurationMs: 120_000 },
      ],
      playbackFormats: [
        { key: '398:', itag: 398, mimeType: 'video/mp4; codecs="av01.0.05M.08"', bitrate: 800_000, width: 1_280, height: 720, initRange: { start: 0, end: 31 }, indexRange: { start: 32, end: 63 } },
        { key: '251:', itag: 251, mimeType: 'audio/webm; codecs="opus"', bitrate: 130_000, initRange: { start: 0, end: 23 }, indexRange: { start: 24, end: 47 } },
      ],
      storyboards: [],
      captions: [],
      translations: [],
      endScreen: [],
      clientInfo: { clientName: 1, clientVersion: '2.20261008.00.00' },
      mint: async () => 'AAAA',
      recoverMint: vi.fn(async () => {}),
    }

    let pushAudioTail!: () => void
    let harvestCancelled = false
    vi.mocked(egressFetch)
      .mockImplementationOnce(async () => new Response(new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(initPart(1, 398, videoInit))
          controller.enqueue(part(UMPPartId.MEDIA_HEADER, MediaHeader.encode({
            headerId: 2,
            itag: 251,
            startMs: '0',
            durationMs: '5000',
            contentLength: String(audioSeg.byteLength),
          }).finish()))
          await new Promise<void>((resolve) => { pushAudioTail = resolve })
          controller.enqueue(part(UMPPartId.MEDIA, Uint8Array.of(2, ...audioSeg)))
          controller.enqueue(part(UMPPartId.MEDIA_END, [2]))
        },
        cancel() {
          harvestCancelled = true
        },
      })))

    const session = createSabrSession(vodSource, 720)
    let fakeNow = 1_000
    const nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => fakeNow)
    try {
      await session.requestSegment({
        requestId: 'v-init', sessionId: 's', generation: 0, track: 'video', kind: 'init', formatKey: '398:', range: { start: 0, end: 31 }, startTimeMs: 0, snapshot,
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
      fakeNow = 1_025
      pushAudioTail()
      const audio0 = await session.requestSegment({
        requestId: 'a-0', sessionId: 's', generation: 0, track: 'audio', kind: 'media', formatKey: '251:', startTimeMs: 0, snapshot,
      })
      expect(audio0.elapsedMs).toBe(0)
    } finally {
      nowSpy.mockRestore()
    }

    expect(harvestCancelled).toBe(false)
    session.cancelHarvest()
    await vi.waitFor(() => expect(harvestCancelled).toBe(true))
    session.close()
  })
})

describe('post-seek VOD dual-track requests and single-track harvest isolation', () => {
  const video = { itag: 398, lastModified: '1', width: 1_280, height: 720, mimeType: 'video/mp4; codecs="av01.0.05M.08"', bitrate: 800_000, approxDurationMs: 120_000 }
  const audio = { itag: 251, lastModified: '1', mimeType: 'audio/webm; codecs="opus"', bitrate: 130_000, approxDurationMs: 120_000 }
  const recoverMint = vi.fn(async () => {})
  const snapshot = { currentTimeMs: 30_000, playbackRate: 1, bandwidthEstimate: 10_000_000, viewportWidth: 1_280, viewportHeight: 720 }

  const makeSource = (): SabrSource => ({
    videoId: 'vod-seek-opt',
    isLive: false,
    durationMs: 120_000,
    manifest: '<MPD/>',
    streamingUrl: 'https://rr1---sn-test.googlevideo.com/videoplayback?id=1',
    ustreamerConfig: 'AA==',
    formats: [video, audio],
    playbackFormats: [
      { key: '398:', itag: 398, mimeType: video.mimeType, bitrate: 800_000, width: 1_280, height: 720, initRange: { start: 0, end: 31 }, indexRange: { start: 32, end: 63 } },
      { key: '251:', itag: 251, mimeType: audio.mimeType, bitrate: 130_000, initRange: { start: 0, end: 23 }, indexRange: { start: 24, end: 47 } },
    ],
    storyboards: [],
    captions: [],
    translations: [],
    endScreen: [],
    clientInfo: { clientName: 1, clientVersion: '2.20261008.00.00' },
    mint: async () => 'AAAA',
    recoverMint,
  })

  const mediaPart = (headerId: number, itag: number, startMs: number, dataBytes: number[]) => join([
    part(UMPPartId.MEDIA_HEADER, MediaHeader.encode({
      headerId,
      itag,
      formatId: { itag, lastModified: '1' },
      sequenceNumber: 1,
      startMs: String(startMs),
      durationMs: '5000',
      contentLength: String(dataBytes.length),
    }).finish()),
    part(UMPPartId.MEDIA, Uint8Array.of(headerId, ...dataBytes)),
    part(UMPPartId.MEDIA_END, [headerId]),
  ])

  beforeEach(() => {
    vi.stubGlobal('MediaSource', { isTypeSupported: () => true })
    recoverMint.mockReset()
    vi.mocked(egressFetch).mockReset()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('forgets a provisional sign-in request when playback starts, including after a later seek', async () => {
    const startupLogin = { status: 'LOGIN_REQUIRED', title: 'Sign in', manualRetry: true, final: false }
    const session = createSabrSession({ ...makeSource(), startupLogin }, 720)
    vi.mocked(egressFetch)
      .mockResolvedValueOnce(new Response(mediaPart(1, 398, 0, [10, 11, 12])))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
    const first = { requestId: 'one', sessionId: 's', generation: 0, track: 'video', kind: 'media', formatKey: '398:', startTimeMs: 0, snapshot } as const
    const media = await session.requestSegment(first)
    expect(media.data?.byteLength).toBe(3)
    await expect(session.requestSegment({ ...first, requestId: 'two', generation: 1, startTimeMs: 60_000 }))
      .rejects.toMatchObject({ name: 'SabrSessionRefreshError', status: 403 })
    session.close()
  })

  it('does not stall a single-track VOD companion request in cache-wait behind a single-track harvest', async () => {
    let neverEndsController!: ReadableStreamDefaultController<Uint8Array>
    let videoHarvestCancelled = false
    vi.mocked(egressFetch)
      .mockImplementationOnce(async () => new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          neverEndsController = controller
          controller.enqueue(mediaPart(1, 398, 0, [10, 11, 12]))
        },
        cancel() {
          videoHarvestCancelled = true
        },
      })))
      .mockImplementationOnce(async () => new Response(mediaPart(2, 251, 0, [20, 21, 22])))

    const session = createSabrSession(makeSource(), 720)
    // Generation 0 is single-track video; its trailing UMP body stays open as an active harvest.
    const video0 = await session.requestSegment({
      requestId: 'v0', sessionId: 's', generation: 0, track: 'video', kind: 'media', formatKey: '398:', startTimeMs: 0, snapshot,
    })
    expect(video0.end ? [] : [...new Uint8Array(video0.data)]).toEqual([10, 11, 12])

    const audioEvents: string[] = []
    const audio0 = await session.requestSegment(
      { requestId: 'a0', sessionId: 's', generation: 0, track: 'audio', kind: 'media', formatKey: '251:', startTimeMs: 0, snapshot },
      (phase) => audioEvents.push(phase),
    )
    expect(videoHarvestCancelled).toBe(true)
    expect(audioEvents).not.toContain('cache-wait')
    expect(audio0.end ? [] : [...new Uint8Array(audio0.data)]).toEqual([20, 21, 22])
    expect(vi.mocked(egressFetch)).toHaveBeenCalledTimes(2)
    try { neverEndsController.close() } catch {}
    session.close()
  })

  it('sends dual-track on first uncached post-seek VOD request, serves companion from harvest, and falls back to single-track on retry', async () => {
    const requests: ReturnType<typeof VideoPlaybackAbrRequest.decode>[] = []
    let releaseTail!: () => void
    let callIndex = 0
    vi.mocked(egressFetch).mockImplementation(async (_url, init) => {
      requests.push(VideoPlaybackAbrRequest.decode(new Uint8Array(init?.body as ArrayBuffer)))
      callIndex += 1
      if (callIndex === 1) {
        return new Response(new ReadableStream<Uint8Array>({
          async start(controller) {
            controller.enqueue(mediaPart(1, 398, 30_000, [1, 2, 3, 4]))
            await new Promise<void>((resolve) => { releaseTail = resolve })
            controller.enqueue(mediaPart(2, 251, 30_000, [5, 6, 7]))
            controller.close()
          },
        }))
      }
      if (callIndex === 2) {
        // First attempt on generation 2 returns no media so retry runs single-track.
        return new Response(part(UMPPartId.STREAM_PROTECTION_STATUS, StreamProtectionStatus.encode({ status: 1 }).finish()))
      }
      return new Response(mediaPart(3, 398, 60_000, [8, 9]))
    })

    const session = createSabrSession(makeSource(), 720)
    const videoSeek = await session.requestSegment({
      requestId: 'v-seek1', sessionId: 's', generation: 1, track: 'video', kind: 'media', formatKey: '398:', startTimeMs: 30_000, snapshot,
    })
    expect(videoSeek.end ? [] : [...new Uint8Array(videoSeek.data)]).toEqual([1, 2, 3, 4])

    const audioSeekPromise = session.requestSegment({
      requestId: 'a-seek1', sessionId: 's', generation: 1, track: 'audio', kind: 'media', formatKey: '251:', startTimeMs: 30_000, snapshot,
    })
    releaseTail()
    const audioSeek = await audioSeekPromise
    expect(audioSeek.end ? [] : [...new Uint8Array(audioSeek.data)]).toEqual([5, 6, 7])
    expect(vi.mocked(egressFetch)).toHaveBeenCalledTimes(1)
    expect(requests[0]?.clientAbrState?.enabledTrackTypesBitfield).toBe(0)
    expect(requests[0]?.selectedFormatIds.map((f) => f.itag).sort()).toEqual([251, 398])
    expect(requests[0]?.bufferedRanges).toEqual([])

    // Post-seek generation 2: attempt 0 sends dual-track, retry falls back to VIDEO_ONLY (2).
    const retrySeek = await session.requestSegment({
      requestId: 'v-seek2', sessionId: 's', generation: 2, track: 'video', kind: 'media', formatKey: '398:', startTimeMs: 60_000, snapshot,
    })
    expect(retrySeek.end ? [] : [...new Uint8Array(retrySeek.data)]).toEqual([8, 9])
    expect(requests[1]?.clientAbrState?.enabledTrackTypesBitfield).toBe(0)
    expect(requests[2]?.clientAbrState?.enabledTrackTypesBitfield).toBe(2)
    session.close()
  })

  it.each([true, false])('never asks for the picture when it plays the sound alone, at the start or after a seek, prewarmed: %s', async (prewarmed) => {
    const tracks: (number | undefined)[] = []
    vi.mocked(egressFetch).mockImplementation(async (_url, init) => {
      const { clientAbrState } = VideoPlaybackAbrRequest.decode(new Uint8Array(init?.body as ArrayBuffer))
      tracks.push(clientAbrState?.enabledTrackTypesBitfield)
      const startMs = Number(clientAbrState?.playerTimeMs)
      return new Response(tracks.length > 1 ? mediaPart(2, 251, startMs, [startMs / 5_000]) : join([
        part(UMPPartId.MEDIA_HEADER, MediaHeader.encode({ headerId: 1, itag: 251, isInitSeg: true, contentLength: '48' }).finish()),
        part(UMPPartId.MEDIA, Uint8Array.of(1, ...new Uint8Array(48).fill(7))),
        part(UMPPartId.MEDIA_END, [1]),
        mediaPart(2, 251, 0, [100]),
      ]))
    })
    const session = createSabrSession(makeSource(), 720, undefined, false, undefined, undefined, { soundOnly: true })
    if (prewarmed) session.prewarmStart()
    const ask = async (request: Partial<SegmentRequest>) => {
      const answer = await session.requestSegment({
        requestId: `r${JSON.stringify(request)}`, sessionId: 's', generation: 0, track: 'audio', kind: 'media', formatKey: '251:', startTimeMs: 0, snapshot, ...request,
      })
      return [...new Uint8Array(answer.data!)]
    }
    const [init, index] = await Promise.all([ask({ kind: 'init', range: { start: 0, end: 23 } }), ask({ kind: 'init', range: { start: 24, end: 47 } })])
    expect([init!.length, index!.length]).toEqual([24, 24])
    expect([await ask({}), await ask({ startTimeMs: 5_000 }), await ask({ generation: 1, startTimeMs: 60_000 })]).toEqual([[100], [1], [12]])
    // one request for the init, the index and the first segment
    expect(tracks).toEqual([1, 1, 1])
    session.close()
  })

  it('caches and skips interleaved init segments inside a media response without returning init bytes as media', async () => {
    const videoInit = new Uint8Array(64).fill(9)
    vi.mocked(egressFetch).mockImplementationOnce(async () => new Response(join([
      part(UMPPartId.MEDIA_HEADER, MediaHeader.encode({
        headerId: 1,
        itag: 398,
        isInitSeg: true,
        contentLength: String(videoInit.byteLength),
      }).finish()),
      part(UMPPartId.MEDIA, Uint8Array.of(1, ...videoInit)),
      part(UMPPartId.MEDIA_END, [1]),
      mediaPart(2, 398, 45_000, [42, 43, 44, 45]),
    ])))

    const session = createSabrSession(makeSource(), 720)
    const videoMedia = await session.requestSegment({
      requestId: 'v-interleaved', sessionId: 's', generation: 1, track: 'video', kind: 'media', formatKey: '398:', startTimeMs: 45_000, snapshot,
    })
    expect(videoMedia.end ? [] : [...new Uint8Array(videoMedia.data)]).toEqual([42, 43, 44, 45])

    // Cached init segment satisfies a later init request without another egressFetch call.
    const cachedInit = await session.requestSegment({
      requestId: 'v-init-after', sessionId: 's', generation: 1, track: 'video', kind: 'init', formatKey: '398:', range: { start: 0, end: 31 }, startTimeMs: 45_000, snapshot,
    })
    expect(cachedInit.end ? 0 : cachedInit.data.byteLength).toBe(32)
    expect(vi.mocked(egressFetch)).toHaveBeenCalledTimes(1)
    session.close()
  })

  it('defers resetBufferTracking until prior serialized chain work settles', async () => {
    const requests: ReturnType<typeof VideoPlaybackAbrRequest.decode>[] = []
    let releaseMint!: () => void
    const source = makeSource()
    const mintRecover = vi.fn(() => new Promise<void>((resolve) => { releaseMint = resolve }))
    source.recoverMint = mintRecover

    let callCount = 0
    vi.mocked(egressFetch).mockImplementation(async (_url, init) => {
      requests.push(VideoPlaybackAbrRequest.decode(new Uint8Array(init?.body as ArrayBuffer)))
      callCount += 1
      if (callCount === 1) return new Response(mediaPart(1, 398, 0, [1, 2, 3]))
      if (callCount === 2) {
        const status3 = StreamProtectionStatus.encode({ status: 3 }).finish()
        return new Response(part(UMPPartId.STREAM_PROTECTION_STATUS, status3))
      }
      return new Response(mediaPart(2, 398, 10_000, [4, 5, 6]))
    })

    const session = createSabrSession(source, 720)
    // Populates initializedFormats for 398: at generation 0.
    await session.requestSegment({
      requestId: 'g0-1', sessionId: 's', generation: 0, track: 'video', kind: 'media', formatKey: '398:', startTimeMs: 0, snapshot,
    })
    // Triggers 403 -> pauses on source.recoverMint while holding chain.
    const pendingG0 = session.requestSegment({
      requestId: 'g0-2', sessionId: 's', generation: 0, track: 'video', kind: 'media', formatKey: '398:', startTimeMs: 5_000, snapshot,
    })
    await vi.waitFor(() => expect(mintRecover).toHaveBeenCalledTimes(1))

    // Enqueue generation 1 while g0-2 is mid-retry; g0-2 retry must still see initializedFormats for 398:.
    const pendingG1 = session.requestSegment({
      requestId: 'g1-1', sessionId: 's', generation: 1, track: 'video', kind: 'media', formatKey: '398:', startTimeMs: 30_000, snapshot,
    })
    releaseMint()
    await Promise.all([pendingG0, pendingG1])

    const retryReq = requests[2]!
    expect(retryReq.bufferedRanges.some((range) => range.formatId?.itag === 398 && range.startSegmentIndex === 1)).toBe(true)
    session.close()
  })

  it('delivers media when a non-init MEDIA_HEADER reuses a headerId after an unclosed init header', async () => {
    const partialInit = new Uint8Array(16).fill(8)
    vi.mocked(egressFetch).mockImplementationOnce(async () => new Response(join([
      part(UMPPartId.MEDIA_HEADER, MediaHeader.encode({
        headerId: 1,
        itag: 398,
        isInitSeg: true,
        contentLength: String(partialInit.byteLength),
      }).finish()),
      part(UMPPartId.MEDIA, Uint8Array.of(1, ...partialInit.subarray(0, 8))),
      // Server reuses headerId 1 for real media without closing the init with MEDIA_END.
      mediaPart(1, 398, 45_000, [51, 52, 53]),
    ])))

    const session = createSabrSession(makeSource(), 720)
    const videoMedia = await session.requestSegment({
      requestId: 'v-reuse-id', sessionId: 's', generation: 1, track: 'video', kind: 'media', formatKey: '398:', startTimeMs: 45_000, snapshot,
    })
    expect(videoMedia.end ? [] : [...new Uint8Array(videoMedia.data)]).toEqual([51, 52, 53])
    session.close()
  })

  it('enables dual-track media on an exact companion segment boundary seek', async () => {
    const requests: ReturnType<typeof VideoPlaybackAbrRequest.decode>[] = []
    vi.mocked(egressFetch).mockImplementation(async (_url, init) => {
      requests.push(VideoPlaybackAbrRequest.decode(new Uint8Array(init?.body as ArrayBuffer)))
      if (requests.length === 1) {
        return new Response(mediaPart(1, 251, 0, [1, 2]))
      }
      return new Response(join([
        mediaPart(1, 398, 5_000, [3, 4]),
        mediaPart(2, 251, 5_000, [5, 6]),
      ]))
    })

    const session = createSabrSession(makeSource(), 720)
    await session.requestSegment({
      requestId: 'a-boundary-0', sessionId: 's', generation: 0, track: 'audio', kind: 'media', formatKey: '251:', startTimeMs: 0, snapshot,
    })
    // Companion audio cached [0, 5000); seeking directly to 5_000 must still ask dual-track.
    const seekMedia = await session.requestSegment({
      requestId: 'v-boundary-5s', sessionId: 's', generation: 1, track: 'video', kind: 'media', formatKey: '398:', startTimeMs: 5_000, snapshot,
    })
    expect(seekMedia.end ? [] : [...new Uint8Array(seekMedia.data)]).toEqual([3, 4])
    expect(requests[1]?.clientAbrState?.enabledTrackTypesBitfield).toBe(0)
    expect(requests[1]?.selectedFormatIds.map((f) => f.itag).sort()).toEqual([251, 398])
    session.close()
  })

  it('cancels stale generation-0 readers instead of clobbering a newer generation activeHarvest', async () => {
    let releasePrewarm!: () => void
    const prewarmReady = new Promise<void>((resolve) => { releasePrewarm = resolve })
    const staleReaderCancel = vi.fn()
    let releaseSeekTail!: () => void
    const seekTailGate = new Promise<void>((resolve) => { releaseSeekTail = resolve })

    let callCount = 0
    vi.mocked(egressFetch).mockImplementation(async () => {
      callCount += 1
      if (callCount === 1) {
        await prewarmReady
        return new Response(new ReadableStream({
          start(controller) {
            controller.enqueue(mediaPart(1, 398, 0, [1, 2]))
          },
          cancel: staleReaderCancel,
        }))
      }
      return new Response(new ReadableStream({
        async start(controller) {
          controller.enqueue(mediaPart(1, 398, 30_000, [3, 4]))
          await seekTailGate
          controller.enqueue(mediaPart(2, 251, 30_000, [5, 6]))
          controller.close()
        },
      }))
    })

    const session = createSabrSession(makeSource(), 720)
    session.prewarmStart()
    const videoSeek = await session.requestSegment({
      requestId: 'v-new-gen', sessionId: 's', generation: 1, track: 'video', kind: 'media', formatKey: '398:', startTimeMs: 30_000, snapshot,
    })
    expect(videoSeek.end ? [] : [...new Uint8Array(videoSeek.data)]).toEqual([3, 4])

    // Release stale generation-0 response while generation-1 activeHarvest is open.
    releasePrewarm()
    await vi.waitFor(() => expect(staleReaderCancel).toHaveBeenCalledTimes(1))

    const audioSeekPromise = session.requestSegment({
      requestId: 'a-new-gen', sessionId: 's', generation: 1, track: 'audio', kind: 'media', formatKey: '251:', startTimeMs: 30_000, snapshot,
    })
    releaseSeekTail()
    const audioSeek = await audioSeekPromise
    expect(audioSeek.end ? [] : [...new Uint8Array(audioSeek.data)]).toEqual([5, 6])
    expect(vi.mocked(egressFetch)).toHaveBeenCalledTimes(2)
    session.close()
  })

  it('throws a session refresh error on HTTP 403 in one request without calling recoverMint', async () => {
    vi.mocked(egressFetch).mockResolvedValueOnce(new Response(null, { status: 403 }))
    const source = makeSource()
    const session = createSabrSession(source, 720)

    const error = await session.requestSegment({
      requestId: 'v-403', sessionId: 's', generation: 0, track: 'video', kind: 'media', formatKey: '398:', startTimeMs: 0, snapshot,
    }).catch((err: unknown) => err)

    expect(isSabrSessionRefreshError(error)).toBe(true)
    expect((error as Error).message).toContain('403')
    expect(vi.mocked(egressFetch)).toHaveBeenCalledTimes(1)
    expect(recoverMint).not.toHaveBeenCalled()
    session.close()
  })

  it('clears a pending activeDelayPromise when advancing seek generation', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      let callCount = 0
      const backoff = NextRequestPolicy.encode({ backoffTimeMs: 10_000 }).finish()
      vi.mocked(egressFetch).mockImplementation(async () => {
        callCount += 1
        if (callCount === 1) {
          return new Response(join([
            part(UMPPartId.NEXT_REQUEST_POLICY, backoff),
            mediaPart(1, 398, 0, [1, 2]),
          ]))
        }
        return new Response(mediaPart(2, 398, 30_000, [3, 4]))
      })

      const session = createSabrSession(makeSource(), 720)
      const opening = await session.requestSegment({
        requestId: 'v-open', sessionId: 's', generation: 0, track: 'video', kind: 'media', formatKey: '398:', startTimeMs: 0, snapshot,
      })
      expect(opening.end ? [] : [...new Uint8Array(opening.data)]).toEqual([1, 2])

      // Advancing generation must clear activeDelayPromise so the seek does not wait 10s.
      const seek = session.requestSegment({
        requestId: 'v-seek', sessionId: 's', generation: 1, track: 'video', kind: 'media', formatKey: '398:', startTimeMs: 30_000, snapshot,
      })
      await vi.advanceTimersByTimeAsync(0)
      const seekResult = await seek
      expect(seekResult.end ? [] : [...new Uint8Array(seekResult.data)]).toEqual([3, 4])
      session.close()
    } finally {
      vi.useRealTimers()
    }
  })

  it('applies control parts arriving during activeHarvest to subsequent requests', async () => {
    let tailController!: ReadableStreamDefaultController<Uint8Array>
    const requests: { url: string, abr: ReturnType<typeof VideoPlaybackAbrRequest.decode> }[] = []
    let callCount = 0

    vi.mocked(egressFetch).mockImplementation(async (url, init) => {
      requests.push({
        url,
        abr: VideoPlaybackAbrRequest.decode(new Uint8Array(init?.body as ArrayBuffer)),
      })
      callCount += 1
      if (callCount === 1) {
        return new Response(new ReadableStream<Uint8Array>({
          start(controller) {
            tailController = controller
            controller.enqueue(mediaPart(1, 398, 0, [1, 2]))
          },
        }))
      }
      return new Response(mediaPart(2, 398, 10_000, [3, 4]))
    })

    const session = createSabrSession(makeSource(), 720)
    const first = await session.requestSegment({
      requestId: 'v-first', sessionId: 's', generation: 0, track: 'video', kind: 'media', formatKey: '398:', startTimeMs: 0, snapshot,
    })
    expect(first.end ? [] : [...new Uint8Array(first.data)]).toEqual([1, 2])

    const expectedCookieBytes = PlaybackCookie.encode({ resolution: 720 }).finish()
    tailController.enqueue(join([
      part(UMPPartId.SABR_REDIRECT, SabrRedirect.encode({ url: 'https://rr2---sn-harvest.googlevideo.com/videoplayback?id=2' }).finish()),
      part(UMPPartId.NEXT_REQUEST_POLICY, NextRequestPolicy.encode({ playbackCookie: { resolution: 720 } }).finish()),
      part(UMPPartId.SABR_CONTEXT_UPDATE, SabrContextUpdate.encode({
        type: 7,
        scope: 1,
        value: new Uint8Array([9, 8]),
        sendByDefault: false,
        writePolicy: SabrContextWritePolicy.OVERWRITE,
      }).finish()),
      part(UMPPartId.SABR_CONTEXT_SENDING_POLICY, SabrContextSendingPolicy.encode({
        startPolicy: [7],
        stopPolicy: [],
        discardPolicy: [],
      }).finish()),
    ]))
    tailController.close()

    await new Promise((resolve) => setTimeout(resolve, 10))
    const second = await session.requestSegment({
      requestId: 'v-second', sessionId: 's', generation: 0, track: 'video', kind: 'media', formatKey: '398:', startTimeMs: 10_000, snapshot,
    })
    expect(second.end ? [] : [...new Uint8Array(second.data)]).toEqual([3, 4])
    expect(requests[1]!.url).toContain('https://rr2---sn-harvest.googlevideo.com/videoplayback')
    expect(requests[1]!.abr.streamerContext?.playbackCookie).toEqual(expectedCookieBytes)
    expect(requests[1]!.abr.streamerContext?.sabrContexts).toEqual([
      expect.objectContaining({ type: 7, value: new Uint8Array([9, 8]) }),
    ])
    session.close()
  })

  it('releases the serialized chain immediately on abort while requestFilter is parked on activeDelayPromise', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      let callCount = 0
      const backoff = NextRequestPolicy.encode({ backoffTimeMs: 10_000 }).finish()
      vi.mocked(egressFetch).mockImplementation(async () => {
        callCount += 1
        if (callCount === 1) {
          return new Response(join([
            part(UMPPartId.NEXT_REQUEST_POLICY, backoff),
            mediaPart(1, 398, 0, [1, 2]),
          ]))
        }
        return new Response(mediaPart(2, 398, 30_000, [3, 4]))
      })

      const session = createSabrSession(makeSource(), 720)
      const opening = await session.requestSegment({
        requestId: 'v-open', sessionId: 's', generation: 0, track: 'video', kind: 'media', formatKey: '398:', startTimeMs: 0, snapshot,
      })
      expect(opening.end ? [] : [...new Uint8Array(opening.data)]).toEqual([1, 2])

      const abortController = new AbortController()
      const parked = session.requestSegment({
        requestId: 'v-parked',
        sessionId: 's',
        generation: 0,
        track: 'video',
        kind: 'media',
        formatKey: '398:',
        startTimeMs: 5_000,
        snapshot,
      }, undefined, abortController.signal)
      await vi.advanceTimersByTimeAsync(0)
      expect(vi.mocked(egressFetch)).toHaveBeenCalledTimes(1)

      abortController.abort(new DOMException('Aborted', 'AbortError'))
      const seek = session.requestSegment({
        requestId: 'v-seek',
        sessionId: 's',
        generation: 1,
        track: 'video',
        kind: 'media',
        formatKey: '398:',
        startTimeMs: 30_000,
        snapshot,
      })
      await vi.advanceTimersByTimeAsync(0)
      await expect(parked).rejects.toThrow()
      const seekResult = await seek
      expect(seekResult.end ? [] : [...new Uint8Array(seekResult.data)]).toEqual([3, 4])
      session.close()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('cold-start 403 in-place upgrade', () => {
  const video = { itag: 398, lastModified: '1', width: 1_280, height: 720, mimeType: 'video/mp4; codecs="av01.0.05M.08"', bitrate: 800_000, approxDurationMs: 120_000 }
  const audio = { itag: 251, lastModified: '1', mimeType: 'audio/webm; codecs="opus"', bitrate: 130_000, approxDurationMs: 120_000 }
  const snapshot = { currentTimeMs: 0, playbackRate: 1, bandwidthEstimate: 10_000_000, viewportWidth: 1_280, viewportHeight: 720 }

  const initPart = (headerId: number, itag: number, initBytes: Uint8Array) => join([
    part(UMPPartId.MEDIA_HEADER, MediaHeader.encode({
      headerId,
      itag,
      isInitSeg: true,
      contentLength: String(initBytes.byteLength),
    }).finish()),
    part(UMPPartId.MEDIA, Uint8Array.of(headerId, ...initBytes)),
    part(UMPPartId.MEDIA_END, [headerId]),
  ])

  const mediaPart = (headerId: number, itag: number, startMs: number, dataBytes: number[]) => join([
    part(UMPPartId.MEDIA_HEADER, MediaHeader.encode({
      headerId,
      itag,
      formatId: { itag, lastModified: '1' },
      sequenceNumber: 1,
      startMs: String(startMs),
      durationMs: '5000',
      contentLength: String(dataBytes.length),
    }).finish()),
    part(UMPPartId.MEDIA, Uint8Array.of(headerId, ...dataBytes)),
    part(UMPPartId.MEDIA_END, [headerId]),
  ])

  const baseSource = (): Omit<SabrSource, 'mint' | 'recoverMint'> => ({
    videoId: 'cold-upgrade-vod',
    isLive: false,
    durationMs: 120_000,
    manifest: '<MPD/>',
    streamingUrl: 'https://rr1---sn-test.googlevideo.com/videoplayback?id=1',
    ustreamerConfig: 'AA==',
    formats: [video, audio],
    playbackFormats: [
      { key: '398:', itag: 398, mimeType: video.mimeType, bitrate: 800_000, width: 1_280, height: 720 },
      { key: '251:', itag: 251, mimeType: audio.mimeType, bitrate: 130_000 },
    ],
    storyboards: [],
    captions: [],
    translations: [],
    endScreen: [],
    clientInfo: { clientName: 1, clientVersion: '2.20261008.00.00' },
  })

  beforeEach(() => {
    vi.stubGlobal('MediaSource', { isTypeSupported: () => true })
    vi.mocked(egressFetch).mockReset()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('upgrades cold-start 403 once in place, preserves Range header on init retry, and re-mints from warm session', async () => {
    let warm = false
    const upgradeColdMint = vi.fn(async () => {
      warm = true
      return true
    })
    const recoverMint = vi.fn(async () => {})
    const source: SabrSource = {
      ...baseSource(),
      mint: async () => (warm ? 'WARM' : 'COLD'),
      mintWithKind: async () => (warm ? { token: 'WARM', kind: 'session' } : { token: 'COLD', kind: 'cold' }),
      upgradeColdMint,
      recoverMint,
    }

    const tokens: Uint8Array[] = []
    const phases: string[] = []
    const initPayload = Uint8Array.from({ length: 64 }, (_, i) => i + 1)
    vi.mocked(egressFetch)
      .mockImplementationOnce(async (_url, init) => {
        const decoded = VideoPlaybackAbrRequest.decode(new Uint8Array(init?.body as ArrayBuffer))
        tokens.push(decoded.streamerContext?.poToken ?? new Uint8Array())
        return new Response(null, { status: 403 })
      })
      .mockImplementationOnce(async (_url, init) => {
        const decoded = VideoPlaybackAbrRequest.decode(new Uint8Array(init?.body as ArrayBuffer))
        tokens.push(decoded.streamerContext?.poToken ?? new Uint8Array())
        return new Response(initPart(1, 398, initPayload))
      })

    const session = createSabrSession(source, 720)
    const result = await session.requestSegment({
      requestId: 'v-init-403',
      sessionId: 's',
      generation: 0,
      track: 'video',
      kind: 'init',
      formatKey: '398:',
      range: { start: 0, end: 31 },
      startTimeMs: 0,
      snapshot,
    }, (phase) => phases.push(phase))

    expect(upgradeColdMint).toHaveBeenCalledTimes(1)
    expect(recoverMint).not.toHaveBeenCalled()
    expect(phases).toContain('token-upgrade')
    expect(tokens.map((bytes) => btoa(String.fromCharCode(...bytes)))).toEqual(['COLD', 'WARM'])
    // Only preserved Range (bytes=0-31) on retry makes SabrUmpProcessor slice the 64-byte payload to 32 bytes.
    expect(result.end ? [] : Array.from(new Uint8Array(result.data))).toEqual(Array.from(initPayload.slice(0, 32)))
    session.close()
  })

  it('throws SabrSessionRefreshError(403) without calling upgradeColdMint a second time if the upgraded retry also returns 403', async () => {
    let warm = false
    const upgradeColdMint = vi.fn(async () => {
      warm = true
      return true
    })
    const source: SabrSource = {
      ...baseSource(),
      mint: async () => (warm ? 'WARM' : 'COLD'),
      mintWithKind: async () => (warm ? { token: 'WARM', kind: 'session' } : { token: 'COLD', kind: 'cold' }),
      upgradeColdMint,
      recoverMint: vi.fn(async () => {}),
    }

    vi.mocked(egressFetch)
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))

    const session = createSabrSession(source, 720)
    const error = await session.requestSegment({
      requestId: 'v-double-403',
      sessionId: 's',
      generation: 0,
      track: 'video',
      kind: 'media',
      formatKey: '398:',
      startTimeMs: 0,
      snapshot,
    }).catch((err: unknown) => err)

    expect(isSabrSessionRefreshError(error)).toBe(true)
    expect((error as { status?: number }).status).toBe(403)
    expect(upgradeColdMint).toHaveBeenCalledTimes(1)
    expect(vi.mocked(egressFetch)).toHaveBeenCalledTimes(2)
    session.close()
  })

  it('does not call upgradeColdMint on 403 when the request did not mint a cold token', async () => {
    const upgradeColdMint = vi.fn(async () => true)
    const source: SabrSource = {
      ...baseSource(),
      mint: async () => 'WARM',
      mintWithKind: async () => ({ token: 'WARM', kind: 'session' }),
      upgradeColdMint,
      recoverMint: vi.fn(async () => {}),
    }

    vi.mocked(egressFetch).mockResolvedValueOnce(new Response(null, { status: 403 }))

    const session = createSabrSession(source, 720)
    const error = await session.requestSegment({
      requestId: 'v-noncold-403',
      sessionId: 's',
      generation: 0,
      track: 'video',
      kind: 'media',
      formatKey: '398:',
      startTimeMs: 0,
      snapshot,
    }).catch((err: unknown) => err)

    expect(isSabrSessionRefreshError(error)).toBe(true)
    expect((error as { status?: number }).status).toBe(403)
    expect(upgradeColdMint).not.toHaveBeenCalled()
    expect(vi.mocked(egressFetch)).toHaveBeenCalledTimes(1)
    session.close()
  })

  it('rejects cleanly with the abort reason when signal aborts while upgradeColdMint is pending', async () => {
    let resolveUpgrade!: (ok: boolean) => void
    const upgradeColdMint = vi.fn(() => new Promise<boolean>((resolve) => { resolveUpgrade = resolve }))
    const source: SabrSource = {
      ...baseSource(),
      mint: async () => 'COLD',
      mintWithKind: async () => ({ token: 'COLD', kind: 'cold' }),
      upgradeColdMint,
      recoverMint: vi.fn(async () => {}),
    }

    vi.mocked(egressFetch).mockResolvedValueOnce(new Response(null, { status: 403 }))

    const session = createSabrSession(source, 720)
    const controller = new AbortController()
    const reason = new DOMException('Aborted', 'AbortError')
    const request = session.requestSegment({
      requestId: 'v-abort-upgrade',
      sessionId: 's',
      generation: 0,
      track: 'video',
      kind: 'media',
      formatKey: '398:',
      startTimeMs: 0,
      snapshot,
    }, undefined, controller.signal)

    await vi.waitFor(() => expect(upgradeColdMint).toHaveBeenCalledTimes(1))
    controller.abort(reason)
    await expect(request).rejects.toBe(reason)
    expect(vi.mocked(egressFetch)).toHaveBeenCalledTimes(1)
    resolveUpgrade(true)
    await Promise.resolve()
    // Follow-up media request still works cleanly with mediaPart.
    vi.mocked(egressFetch).mockResolvedValueOnce(new Response(mediaPart(1, 398, 5_000, [1, 2])))
    const next = await session.requestSegment({
      requestId: 'v-after-abort',
      sessionId: 's',
      generation: 1,
      track: 'video',
      kind: 'media',
      formatKey: '398:',
      startTimeMs: 5_000,
      snapshot,
    })
    expect(next.end ? [] : [...new Uint8Array(next.data)]).toEqual([1, 2])
    session.close()
  })

  it('tracks cold tokens per request so an overlapping attested request returning 403 does not trigger upgradeColdMint', async () => {
    let releaseFirstMint!: () => void
    let mintCalls = 0
    const upgradeColdMint = vi.fn(async () => true)
    const source: SabrSource = {
      ...baseSource(),
      mint: async () => 'WARM',
      mintWithKind: async () => {
        if (++mintCalls === 1) {
          await new Promise<void>((resolve) => { releaseFirstMint = resolve })
          return { token: 'COLD', kind: 'cold' }
        }
        return { token: 'WARM', kind: 'session' }
      },
      upgradeColdMint,
      recoverMint: vi.fn(async () => {}),
    }

    vi.mocked(egressFetch).mockImplementation(async (_url, init) => {
      const decoded = VideoPlaybackAbrRequest.decode(new Uint8Array(init?.body as ArrayBuffer))
      const token = btoa(String.fromCharCode(...(decoded.streamerContext?.poToken ?? [])))
      if (token === 'WARM') return new Response(null, { status: 403 })
      return new Response(initPart(1, 398, new Uint8Array(32).fill(5)))
    })

    const session = createSabrSession(source, 720)
    const videoInitPromise = session.requestSegment({
      requestId: 'v-overlap',
      sessionId: 's',
      generation: 0,
      track: 'video',
      kind: 'init',
      formatKey: '398:',
      startTimeMs: 0,
      snapshot,
    })
    await vi.waitFor(() => expect(mintCalls).toBe(1))

    const audioInitPromise = session.requestSegment({
      requestId: 'a-overlap',
      sessionId: 's',
      generation: 0,
      track: 'audio',
      kind: 'init',
      formatKey: '251:',
      startTimeMs: 0,
      snapshot,
    })
    // Wait until the warm audio request is in flight, then let video mint its cold token before audio sees 403.
    await vi.waitFor(() => expect(vi.mocked(egressFetch)).toHaveBeenCalledTimes(1))
    releaseFirstMint()

    const audioError = await audioInitPromise.catch((err: unknown) => err)
    expect(isSabrSessionRefreshError(audioError)).toBe(true)
    expect((audioError as { status?: number }).status).toBe(403)
    expect(upgradeColdMint).not.toHaveBeenCalled()
    expect((await videoInitPromise).end).toBe(false)
    session.close()
  })

  it('upgrades cold-start HTTP 200 streamProtectionStatus 2 in place via upgradeColdMint without calling recoverMint', async () => {
    let warm = false
    const upgradeColdMint = vi.fn(async () => {
      warm = true
      return true
    })
    const recoverMint = vi.fn(async () => {})
    const source: SabrSource = {
      ...baseSource(),
      mint: async () => (warm ? 'WARM' : 'COLD'),
      mintWithKind: async () => (warm ? { token: 'WARM', kind: 'session' } : { token: 'COLD', kind: 'cold' }),
      upgradeColdMint,
      recoverMint,
    }

    const tokens: Uint8Array[] = []
    const phases: string[] = []
    const initPayload = Uint8Array.from({ length: 64 }, (_, i) => i + 1)
    vi.mocked(egressFetch)
      .mockImplementationOnce(async (_url, init) => {
        const decoded = VideoPlaybackAbrRequest.decode(new Uint8Array(init?.body as ArrayBuffer))
        tokens.push(decoded.streamerContext?.poToken ?? new Uint8Array())
        return new Response(part(UMPPartId.STREAM_PROTECTION_STATUS, StreamProtectionStatus.encode({ status: 2 }).finish()), { status: 200 })
      })
      .mockImplementationOnce(async (_url, init) => {
        const decoded = VideoPlaybackAbrRequest.decode(new Uint8Array(init?.body as ArrayBuffer))
        tokens.push(decoded.streamerContext?.poToken ?? new Uint8Array())
        return new Response(initPart(1, 398, initPayload), { status: 200 })
      })

    const session = createSabrSession(source, 720)
    const result = await session.requestSegment({
      requestId: 'v-init-status2',
      sessionId: 's',
      generation: 0,
      track: 'video',
      kind: 'init',
      formatKey: '398:',
      range: { start: 0, end: 31 },
      startTimeMs: 0,
      snapshot,
    }, (phase) => phases.push(phase))

    expect(upgradeColdMint).toHaveBeenCalledTimes(1)
    expect(recoverMint).not.toHaveBeenCalled()
    expect(phases).toContain('token-upgrade')
    expect(tokens.map((bytes) => btoa(String.fromCharCode(...bytes)))).toEqual(['COLD', 'WARM'])
    expect(result.end ? [] : Array.from(new Uint8Array(result.data))).toEqual(Array.from(initPayload.slice(0, 32)))
    session.close()
  })

  it('prewarmStart(startTimeMs) targets the requested time, clamps near duration, and serves companion media from harvest', async () => {
    const requests: ReturnType<typeof VideoPlaybackAbrRequest.decode>[] = []
    const videoInit = new Uint8Array(64).fill(1)
    const audioInit = new Uint8Array(48).fill(2)
    vi.mocked(egressFetch)
      .mockImplementationOnce(async (_url, init) => {
        requests.push(VideoPlaybackAbrRequest.decode(new Uint8Array(init?.body as ArrayBuffer)))
        return new Response(join([
          initPart(1, 398, videoInit),
          initPart(2, 251, audioInit),
          mediaPart(3, 251, 1_790_000, [10, 11]),
          mediaPart(4, 398, 1_797_000, [20, 21, 22]),
        ]))
      })
      .mockImplementationOnce(async (_url, init) => {
        requests.push(VideoPlaybackAbrRequest.decode(new Uint8Array(init?.body as ArrayBuffer)))
        return new Response(join([initPart(1, 398, videoInit), initPart(2, 251, audioInit)]))
      })

    const longSource: SabrSource = {
      ...baseSource(),
      durationMs: 3_600_000,
      playbackFormats: [
        { key: '398:', itag: 398, mimeType: video.mimeType, bitrate: 800_000, width: 1_280, height: 720, initRange: { start: 0, end: 31 }, indexRange: { start: 32, end: 63 } },
        { key: '251:', itag: 251, mimeType: audio.mimeType, bitrate: 130_000, initRange: { start: 0, end: 23 }, indexRange: { start: 24, end: 47 } },
      ],
      mint: async () => 'WARM',
      recoverMint: vi.fn(async () => {}),
    }
    const session = createSabrSession(longSource, 720)
    session.prewarmStart(1_800_000)
    const [vInit, aInit] = await Promise.all([
      session.requestSegment({ requestId: 'v-init-mid', sessionId: 's', generation: 0, track: 'video', kind: 'init', formatKey: '398:', range: { start: 0, end: 31 }, startTimeMs: 1_800_000, snapshot }),
      session.requestSegment({ requestId: 'a-init-mid', sessionId: 's', generation: 0, track: 'audio', kind: 'init', formatKey: '251:', range: { start: 0, end: 23 }, startTimeMs: 1_800_000, snapshot }),
    ])
    const [audioSeg, videoSeg] = await Promise.all([
      session.requestSegment({ requestId: 'a-mid', sessionId: 's', generation: 0, track: 'audio', kind: 'media', formatKey: '251:', startTimeMs: 1_790_000, snapshot }),
      session.requestSegment({ requestId: 'v-mid', sessionId: 's', generation: 0, track: 'video', kind: 'media', formatKey: '398:', startTimeMs: 1_797_000, snapshot }),
    ])
    expect(vi.mocked(egressFetch)).toHaveBeenCalledTimes(1)
    expect(requests[0]?.clientAbrState?.playerTimeMs).toBe('1800000')
    expect(vInit.end ? 0 : vInit.data.byteLength).toBe(32)
    expect(aInit.end ? 0 : aInit.data.byteLength).toBe(24)
    expect(audioSeg.end ? [] : [...new Uint8Array(audioSeg.data)]).toEqual([10, 11])
    expect(videoSeg.end ? [] : [...new Uint8Array(videoSeg.data)]).toEqual([20, 21, 22])
    session.close()

    const clamped = createSabrSession(longSource, 720)
    clamped.prewarmStart(9_999_999)
    await vi.waitFor(() => expect(requests).toHaveLength(2))
    expect(requests[1]?.clientAbrState?.playerTimeMs).toBe('3599000')
    clamped.close()
  })

  it('clears activeDelayPromise on upgradeColdMint/recoverFor, subtracts recovery duration from retry backoff, and forwards startTimeMs into mintWithKind', async () => {
    vi.useFakeTimers()
    try {
      const seenStartTimes: Array<number | undefined> = []
      let warm = false
      const upgradeColdMint = vi.fn(async () => {
        warm = true
        return true
      })
      const recoverMint = vi.fn(async () => {
        await new Promise((resolve) => setTimeout(resolve, 1_500))
      })
      const source: SabrSource = {
        ...baseSource(),
        durationMs: 3_600_000,
        mint: async () => (warm ? 'WARM' : 'COLD'),
        mintWithKind: async (options) => {
          seenStartTimes.push(options?.startTimeMs)
          return warm ? { token: 'WARM', kind: 'session' } : { token: 'COLD', kind: 'cold' }
        },
        upgradeColdMint,
        recoverMint,
      }

      const initPayload = Uint8Array.from({ length: 64 }, (_, i) => i + 1)
      vi.mocked(egressFetch)
        // 1. Cold token + status 2 + 2000ms server backoff -> upgraded retry runs immediately without 2s delay.
        .mockResolvedValueOnce(new Response(join([
          part(UMPPartId.STREAM_PROTECTION_STATUS, StreamProtectionStatus.encode({ status: 2 }).finish()),
          part(UMPPartId.NEXT_REQUEST_POLICY, NextRequestPolicy.encode({ backoffTimeMs: 2_000 }).finish()),
        ]), { status: 200 }))
        .mockResolvedValueOnce(new Response(initPart(1, 398, initPayload), { status: 200 }))
        // 2. Attested segment retry with status 3 + 2000ms backoff: recoverMint spends 1500ms -> only 500ms remaining sleep.
        .mockResolvedValueOnce(new Response(join([
          part(UMPPartId.STREAM_PROTECTION_STATUS, StreamProtectionStatus.encode({ status: 3 }).finish()),
          part(UMPPartId.NEXT_REQUEST_POLICY, NextRequestPolicy.encode({ backoffTimeMs: 2_000 }).finish()),
        ]), { status: 200 }))
        .mockResolvedValueOnce(new Response(mediaPart(2, 398, 60_000, [9, 8]), { status: 200 }))

      const session = createSabrSession(source, 720)
      const initResult = await session.requestSegment({
        requestId: 'v-init-nodelay',
        sessionId: 's',
        generation: 0,
        track: 'video',
        kind: 'init',
        formatKey: '398:',
        range: { start: 0, end: 31 },
        startTimeMs: 0,
        snapshot,
      })
      expect(initResult.end ? 0 : initResult.data.byteLength).toBe(32)
      expect(upgradeColdMint).toHaveBeenCalledTimes(1)

      let mediaDone = false
      const mediaPromise = session.requestSegment({
        requestId: 'v-mid-recover',
        sessionId: 's',
        generation: 1,
        track: 'video',
        kind: 'media',
        formatKey: '398:',
        startTimeMs: 60_000,
        snapshot,
      }).then((res) => {
        mediaDone = true
        return res
      })

      await vi.advanceTimersByTimeAsync(1_600)
      expect(recoverMint).toHaveBeenCalledTimes(1)
      expect(mediaDone).toBe(false)
      await vi.advanceTimersByTimeAsync(450)
      const mediaRes = await mediaPromise
      expect(mediaDone).toBe(true)
      expect(mediaRes.end ? [] : [...new Uint8Array(mediaRes.data)]).toEqual([9, 8])
      expect(seenStartTimes).toEqual([0, 0, 60_000, 60_000])
      session.close()
    } finally {
      vi.useRealTimers()
    }
  })

  it('cancels unconsumed response stream readers on delegated redirects or mid-stream failures', async () => {
    const cancelled: string[] = []
    const redirectPayload = join([
      part(UMPPartId.SABR_REDIRECT, SabrRedirect.encode({ url: 'https://rr2---sn-test.googlevideo.com/videoplayback?id=2' }).finish()),
      part(UMPPartId.STREAM_PROTECTION_STATUS, StreamProtectionStatus.encode({ status: 3 }).finish()),
    ])
    const redirectStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(redirectPayload)
        // Leave stream open without closing to simulate trailing chunks after result?.done.
      },
      cancel() {
        cancelled.push('redirect-stream')
      },
    })
    const corruptOpenStream = new ReadableStream<Uint8Array>({
      start(controller) {
        // Wire type 7 inside MEDIA_HEADER throws during decode while the stream remains open.
        controller.enqueue(part(UMPPartId.MEDIA_HEADER, [0x0f]))
      },
      cancel() {
        cancelled.push('corrupt-open-stream')
      },
    })
    vi.mocked(egressFetch)
      .mockResolvedValueOnce(new Response(redirectStream, { status: 200 }))
      .mockResolvedValueOnce(new Response(mediaPart(2, 398, 60_000, [4, 5]), { status: 200 }))
      .mockResolvedValueOnce(new Response(corruptOpenStream, { status: 200 }))

    const source: SabrSource = {
      ...baseSource(),
      durationMs: 600_000,
      mint: async () => 'AAAA',
      recoverMint: vi.fn(async () => {}),
    }
    const session = createSabrSession(source, 720)

    const delegatedResult = await session.requestSegment({
      requestId: 'v-redirect',
      sessionId: 's',
      generation: 1,
      track: 'video',
      kind: 'media',
      formatKey: '398:',
      startTimeMs: 60_000,
      snapshot,
    })
    expect(delegatedResult.end ? [] : [...new Uint8Array(delegatedResult.data)]).toEqual([4, 5])
    expect(cancelled).toContain('redirect-stream')

    await expect(session.requestSegment({
      requestId: 'v-err',
      sessionId: 's',
      generation: 1,
      track: 'video',
      kind: 'media',
      formatKey: '398:',
      startTimeMs: 65_000,
      snapshot: { ...snapshot, currentTimeMs: 65_000 },
    })).rejects.toThrow()
    expect(cancelled).toContain('corrupt-open-stream')
    session.close()
  })

  it('evicts played VOD segments behind currentTimeMs past 16 MiB and caps total cache at 32 MiB', async () => {
    const encodeLargeVarInt = (value: number) => {
      if (value < 128) return [value]
      if (value < 16_384) return [(value & 0x3f) | 0x80, value >> 6]
      const rest = value >>> 4
      return [0xe0 | (value & 0x0f), rest & 0xff, (rest >>> 8) & 0xff, (rest >>> 16) & 0xff]
    }
    const largeMediaPart = (headerId: number, itag: number, startMs: number, sizeBytes: number, sequenceNumber: number) => {
      const headerPayload = MediaHeader.encode({
        headerId,
        itag,
        formatId: { itag, lastModified: '1' },
        sequenceNumber,
        startMs: String(startMs),
        durationMs: '5000',
        contentLength: String(sizeBytes),
      }).finish()
      const mediaType = encodeLargeVarInt(UMPPartId.MEDIA)
      const mediaLen = encodeLargeVarInt(sizeBytes + 1)
      const mediaFrame = new Uint8Array(mediaType.length + mediaLen.length + 1 + sizeBytes)
      mediaFrame.set(mediaType, 0)
      mediaFrame.set(mediaLen, mediaType.length)
      mediaFrame[mediaType.length + mediaLen.length] = headerId
      mediaFrame[mediaType.length + mediaLen.length + 1] = sequenceNumber
      return join([
        part(UMPPartId.MEDIA_HEADER, headerPayload),
        mediaFrame,
        part(UMPPartId.MEDIA_END, [headerId]),
      ])
    }

    const size = 9 * 1024 * 1024
    // Primary 9 MiB at 120s, followed by 9 MiB at 0s (played behind currentTimeMs=120s) and 9 MiB at 125s (ahead).
    const dualStreamPayload = join([
      largeMediaPart(1, 398, 120_000, size, 1),
      largeMediaPart(2, 398, 0, size, 2),
      largeMediaPart(3, 398, 125_000, size, 3),
    ])
    // Second response has 9 MiB at 105s (within 30s behind 120s) and 9 MiB at 130s (ahead), pushing total past 32 MiB.
    const capPayload = join([
      largeMediaPart(4, 398, 130_000, size, 4),
      largeMediaPart(5, 398, 105_000, size, 5),
    ])
    vi.mocked(egressFetch)
      .mockResolvedValueOnce(new Response(dualStreamPayload, { status: 200 }))
      .mockResolvedValueOnce(new Response(capPayload, { status: 200 }))

    const source: SabrSource = {
      ...baseSource(),
      durationMs: 600_000,
      mint: async () => 'AAAA',
      recoverMint: vi.fn(async () => {}),
    }
    const session = createSabrSession(source, 720)

    const primary = await session.requestSegment({
      requestId: 'v-120s',
      sessionId: 's',
      generation: 1,
      track: 'video',
      kind: 'media',
      formatKey: '398:',
      startTimeMs: 120_000,
      snapshot: { ...snapshot, currentTimeMs: 120_000 },
    })
    expect(primary.end ? 0 : primary.data.byteLength).toBe(size)

    // Future segment at 125s stays cached, while played segment at 0s (behind currentTimeMs - 30s) was evicted when cache crossed 16 MiB.
    const cachedFuture = await session.requestSegment({
      requestId: 'v-125s',
      sessionId: 's',
      generation: 1,
      track: 'video',
      kind: 'media',
      formatKey: '398:',
      startTimeMs: 125_000,
      snapshot: { ...snapshot, currentTimeMs: 120_000 },
    })
    expect(cachedFuture.end ? 0 : cachedFuture.data.byteLength).toBe(size)
    expect(vi.mocked(egressFetch)).toHaveBeenCalledTimes(1)

    // Crossing the 32 MiB cap while caching 130s + 105s must evict behind-playhead 105s before keeping ahead-of-playhead 125s/130s.
    await session.requestSegment({
      requestId: 'v-130s',
      sessionId: 's',
      generation: 2,
      track: 'video',
      kind: 'media',
      formatKey: '398:',
      startTimeMs: 130_000,
      snapshot: { ...snapshot, currentTimeMs: 120_000 },
    })
    expect(vi.mocked(egressFetch)).toHaveBeenCalledTimes(2)
    await session.requestSegment({
      requestId: 'v-120s-still-cached',
      sessionId: 's',
      generation: 2,
      track: 'video',
      kind: 'media',
      formatKey: '398:',
      startTimeMs: 120_000,
      snapshot: { ...snapshot, currentTimeMs: 120_000 },
    })
    await session.requestSegment({
      requestId: 'v-125s-still-cached',
      sessionId: 's',
      generation: 2,
      track: 'video',
      kind: 'media',
      formatKey: '398:',
      startTimeMs: 125_000,
      snapshot: { ...snapshot, currentTimeMs: 120_000 },
    })
    expect(vi.mocked(egressFetch)).toHaveBeenCalledTimes(2)

    // Requesting the evicted 0s segment forces a network refetch (fails here because no third mock exists -> not cached).
    const evictedLookup = await session.requestSegment({
      requestId: 'v-0s',
      sessionId: 's',
      generation: 3,
      track: 'video',
      kind: 'media',
      formatKey: '398:',
      startTimeMs: 0,
      snapshot: { ...snapshot, currentTimeMs: 120_000 },
    }).then(() => 'cached', () => 'refetch-miss')
    expect(evictedLookup).toBe('refetch-miss')
    expect(vi.mocked(egressFetch)).toHaveBeenCalledTimes(3)
    session.close()
  })

  it('deduplicates rangeless post-live DVR init fetches, extracts moov init, and matches drifted segment starts (APP-1439)', async () => {
    const mp4Box = (tag: string, payloadLen: number, fill = 0) => {
      const size = 8 + payloadLen
      const out = new Uint8Array(size).fill(fill)
      new DataView(out.buffer).setUint32(0, size)
      for (let i = 0; i < 4; i += 1) out[4 + i] = tag.charCodeAt(i)
      return out
    }
    const videoInit = join([mp4Box('ftyp', 4, 1), mp4Box('moov', 8, 2)])
    const audioInit = new Uint8Array(20).fill(3)
    const driftedMedia = join([videoInit, mp4Box('moof', 12, 4)])
    const mediaPart = (headerId: number, itag: number, startMs: number, bytes: Uint8Array) => join([
      part(UMPPartId.MEDIA_HEADER, MediaHeader.encode({
        headerId,
        itag,
        isInitSeg: false,
        startMs: String(startMs),
        durationMs: '5000',
        contentLength: String(bytes.byteLength),
      }).finish()),
      part(UMPPartId.MEDIA, Uint8Array.of(headerId, ...bytes)),
      part(UMPPartId.MEDIA_END, [headerId]),
    ])
    const initPart = (headerId: number, itag: number, bytes: Uint8Array) => join([
      part(UMPPartId.MEDIA_HEADER, MediaHeader.encode({
        headerId,
        itag,
        isInitSeg: true,
        contentLength: String(bytes.byteLength),
      }).finish()),
      part(UMPPartId.MEDIA, Uint8Array.of(headerId, ...bytes)),
      part(UMPPartId.MEDIA_END, [headerId]),
    ])

    vi.mocked(egressFetch).mockImplementation(async () => new Response(join([
      initPart(1, 140, audioInit),
      mediaPart(2, 299, 5_025, driftedMedia),
    ])))

    const source: SabrSource = {
      videoId: 'post-live-vod',
      isLive: false,
      durationMs: 120_000,
      manifest: '<MPD/>',
      streamingUrl: 'https://rr7.googlevideo.com/videoplayback?id=1',
      ustreamerConfig: 'AA==',
      formats: [
        { itag: 299, lastModified: '1', width: 1_920, height: 1_080, mimeType: 'video/mp4; codecs="avc1.64002a"', bitrate: 6_000_000, approxDurationMs: 120_000 },
        { itag: 140, lastModified: '1', mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 144_000, approxDurationMs: 120_000 },
      ],
      playbackFormats: [
        { key: '299:', itag: 299, mimeType: 'video/mp4; codecs="avc1.64002a"', bitrate: 6_000_000, width: 1_920, height: 1_080, targetDurationMs: 5_000 },
        { key: '140:', itag: 140, mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 144_000, targetDurationMs: 5_000 },
      ],
      storyboards: [],
      captions: [],
      translations: [],
      endScreen: [],
      clientInfo: { clientName: 1, clientVersion: '2.20261008.00.00' },
      mint: async () => 'AAAA',
      recoverMint: vi.fn(async () => {}),
    }

    const session = createSabrSession(source, 1_080)
    const [vInit, aInit] = await Promise.all([
      session.requestSegment({ requestId: 'v-init', sessionId: 's', generation: 0, track: 'video', kind: 'init', formatKey: '299:', startTimeMs: 0, snapshot }),
      session.requestSegment({ requestId: 'a-init', sessionId: 's', generation: 0, track: 'audio', kind: 'init', formatKey: '140:', startTimeMs: 0, snapshot }),
    ])
    expect(vi.mocked(egressFetch)).toHaveBeenCalledTimes(1)
    expect(new Uint8Array(vInit.end ? new ArrayBuffer(0) : vInit.data)).toEqual(videoInit)
    expect(new Uint8Array(aInit.end ? new ArrayBuffer(0) : aInit.data)).toEqual(audioInit)

    const vSeg1 = await session.requestSegment({
      requestId: 'v-seg-1',
      sessionId: 's',
      generation: 0,
      track: 'video',
      kind: 'media',
      formatKey: '299:',
      startTimeMs: 5_000,
      snapshot,
    })
    expect(vi.mocked(egressFetch)).toHaveBeenCalledTimes(1)
    expect(new Uint8Array(vSeg1.end ? new ArrayBuffer(0) : vSeg1.data)).toEqual(driftedMedia)
    session.close()
  })
})
