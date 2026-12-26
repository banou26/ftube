import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'

// the real youtubei.js parses the player response, so a renamed Format field shows here; only the sessions are faked
vi.mock('youtubei.js/web', async (importOriginal) => {
  const actual = await importOriginal<typeof import('youtubei.js/web')>()
  const context = {
    client: { visitorData: 'visitor', clientVersion: '2.20261008.00.00', clientName: 'WEB', osName: 'X11', osVersion: '', userAgent: 'agent' },
  }
  return {
    ...actual,
    Innertube: {
      create: async () => ({ session: { context, player: { decipher: async (url: string) => url } }, actions: { session: {} } }),
    },
  }
})

vi.mock('../../../src/frame/botguard', () => ({
  mintPoToken: vi.fn(),
  recoverPoTokenSession: vi.fn(),
  warmPoTokenSession: vi.fn(),
  clearStoredTokens: vi.fn(),
  resetPoTokenSession: vi.fn(),
}))

vi.mock('../../../src/frame/egress', () => ({ egressFetch: vi.fn(async () => new Response(null)) }))

const VIDEO = 'jfKfPfyJRdk'

const livePlayerResponse = {
  playabilityStatus: { status: 'OK' },
  videoDetails: { videoId: VIDEO, title: 'lofi hip hop radio', lengthSeconds: '0', isLive: true, isLiveContent: true },
  streamingData: {
    serverAbrStreamingUrl: 'https://rr1.googlevideo.com/videoplayback?id=1',
    adaptiveFormats: [
      { itag: 299, mimeType: 'video/mp4; codecs="avc1.64002a"', bitrate: 6_000_000, width: 1920, height: 1080, qualityLabel: '1080p60', targetDurationSec: 2 },
      { itag: 140, mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 128_000, audioQuality: 'AUDIO_QUALITY_MEDIUM', targetDurationSec: 2 },
    ],
  },
  playerConfig: { mediaCommonConfig: { mediaUstreamerRequestConfig: { videoPlaybackUstreamerConfig: 'config' } } },
}

beforeEach(() => {
  vi.resetModules()
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value) },
    removeItem: (key: string) => { storage.delete(key) },
  })
  vi.stubGlobal('fetch', async () => new Response(`<script>var ytInitialPlayerResponse = ${JSON.stringify(livePlayerResponse)};</script>`))
})

afterEach(() => {
  vi.unstubAllGlobals()
})

// the SABR loop paces live segment requests off this, and without it falls back to 5 s for every stream
it("hands a live format's target duration to the SABR session", async () => {
  const { getSabrSource } = await import('../../../src/frame/innertube')
  const source = await getSabrSource(VIDEO)
  expect(source.isLive).toBe(true)
  expect(source.playbackFormats.map((format) => [format.itag, format.targetDurationMs])).toEqual([[299, 2_000], [140, 2_000]])
})

it('keeps dubbed and DRC audio formats while dropping vb=1, and aligns playbackFormats with the DASH manifest', async () => {
  const vodResponse = {
    playabilityStatus: { status: 'OK' },
    videoDetails: { videoId: 'vod-multi', title: 'Multi-track VOD', lengthSeconds: '120', isLive: false },
    streamingData: {
      serverAbrStreamingUrl: 'https://rr1.googlevideo.com/videoplayback?id=2',
      adaptiveFormats: [
        { itag: 399, mimeType: 'video/mp4; codecs="av01.0.08M.08"', bitrate: 2_000_000, width: 1920, height: 1080, qualityLabel: '1080p', approxDurationMs: '120000', initRange: { start: '0', end: '700' }, indexRange: { start: '701', end: '1400' } },
        { itag: 251, mimeType: 'audio/webm; codecs="opus"', bitrate: 130_000, audioQuality: 'AUDIO_QUALITY_MEDIUM', approxDurationMs: '120000', initRange: { start: '0', end: '265' }, indexRange: { start: '266', end: '900' }, xtags: 'Cg8KBWFjb250EgZkdWJiZWQKCgoEbGFuZxICZXM', audioTrack: { id: 'es.3', displayName: 'Spanish', audioIsDefault: false } },
        { itag: 251, mimeType: 'audio/webm; codecs="opus"', bitrate: 131_000, audioQuality: 'AUDIO_QUALITY_MEDIUM', approxDurationMs: '120000', initRange: { start: '0', end: '265' }, indexRange: { start: '266', end: '900' }, isDrc: true, xtags: 'ChEKBWFjb250EghvcmlnaW5hbAoICgNkcmMSATEKDQoEbGFuZxIFZW4tVVM', audioTrack: { id: 'en-US.4', displayName: 'English (US) original', audioIsDefault: true } },
        { itag: 251, mimeType: 'audio/webm; codecs="opus"', bitrate: 130_000, audioQuality: 'AUDIO_QUALITY_MEDIUM', approxDurationMs: '120000', initRange: { start: '0', end: '265' }, indexRange: { start: '266', end: '900' }, xtags: 'ChEKBWFjb250EghvcmlnaW5hbAoNCgRsYW5nEgVlbi1VUw', audioTrack: { id: 'en-US.4', displayName: 'English (US) original', audioIsDefault: true } },
        { itag: 251, mimeType: 'audio/webm; codecs="opus"', bitrate: 129_000, audioQuality: 'AUDIO_QUALITY_MEDIUM', approxDurationMs: '120000', initRange: { start: '0', end: '265' }, indexRange: { start: '266', end: '900' }, isVb: true, xtags: 'ChEKBWFjb250EghvcmlnaW5hbAoNCgRsYW5nEgVlbi1VUwoHCgJ2YhIBMQ', audioTrack: { id: 'en-US.4', displayName: 'English (US) original', audioIsDefault: true } },
      ],
    },
    playerConfig: { mediaCommonConfig: { mediaUstreamerRequestConfig: { videoPlaybackUstreamerConfig: 'config' } } },
  }
  vi.stubGlobal('fetch', async () => new Response(`<script>var ytInitialPlayerResponse = ${JSON.stringify(vodResponse)};</script>`))
  const { getSabrSource } = await import('../../../src/frame/innertube')
  const source = await getSabrSource('vod-multi')
  const audio = source.playbackFormats.filter((format) => !format.width)
  expect(audio.map((format) => ({
    track: format.audioTrackId,
    name: format.audioTrackName,
    drc: Boolean(format.isDrc),
    orig: Boolean(format.isOriginal),
  }))).toEqual([
    { track: 'es.3', name: 'Spanish', drc: false, orig: false },
    { track: 'en-US.4', name: 'English (US) original', drc: true, orig: true },
    { track: 'en-US.4', name: 'English (US) original', drc: false, orig: true },
  ])
  // one data rate for all languages, so the browser is asked about it once, while a download still tells each one's own
  expect(source.manifest.match(/<Representation id="251-[^>]*/g)!.map((sound) => sound.match(/bandwidth="(\d+)"/)![1])).toEqual(['131000', '131000', '131000'])
  expect(audio.map(({ bitrate }) => bitrate)).toEqual([130_000, 131_000, 130_000])
  expect(source.manifest).toContain('id="251-es.3"')
  expect(source.manifest).toContain('id="251-en-US.4-drc"')
  expect(source.manifest).toContain('id="251-en-US.4"')
  expect(source.manifest).not.toContain('-vb')
})

// Shaka prices a variant as video plus audio, so a listed 249 or 250 paired 1080p with 49 kbps Opus on a short estimate
it('lists only the best audio of each kind in the manifest while SABR keeps every audio format', async () => {
  const range = { initRange: { start: '0', end: '265' }, indexRange: { start: '266', end: '900' }, approxDurationMs: '120000' }
  const vodResponse = {
    playabilityStatus: { status: 'OK' },
    videoDetails: { videoId: 'vod-bitrates', title: 'Bitrate ladder VOD', lengthSeconds: '120', isLive: false },
    streamingData: {
      serverAbrStreamingUrl: 'https://rr1.googlevideo.com/videoplayback?id=3',
      adaptiveFormats: [
        { itag: 137, mimeType: 'video/mp4; codecs="avc1.640028"', bitrate: 4_000_000, width: 1920, height: 1080, qualityLabel: '1080p', ...range },
        { itag: 139, mimeType: 'audio/mp4; codecs="mp4a.40.5"', bitrate: 48_000, audioQuality: 'AUDIO_QUALITY_LOW', ...range },
        { itag: 140, mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 129_000, audioQuality: 'AUDIO_QUALITY_MEDIUM', ...range },
        { itag: 249, mimeType: 'audio/webm; codecs="opus"', bitrate: 49_000, audioQuality: 'AUDIO_QUALITY_LOW', ...range },
        { itag: 250, mimeType: 'audio/webm; codecs="opus"', bitrate: 65_000, audioQuality: 'AUDIO_QUALITY_LOW', ...range },
        { itag: 251, mimeType: 'audio/webm; codecs="opus"', bitrate: 137_000, audioQuality: 'AUDIO_QUALITY_MEDIUM', ...range },
        { itag: 258, mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 384_000, audioChannels: 6, audioQuality: 'AUDIO_QUALITY_HIGH', ...range },
      ],
    },
    playerConfig: { mediaCommonConfig: { mediaUstreamerRequestConfig: { videoPlaybackUstreamerConfig: 'config' } } },
  }
  vi.stubGlobal('fetch', async () => new Response(`<script>var ytInitialPlayerResponse = ${JSON.stringify(vodResponse)};</script>`))
  const { getSabrSource } = await import('../../../src/frame/innertube')
  const source = await getSabrSource('vod-bitrates')
  expect(source.playbackFormats.map((format) => format.itag)).toEqual([137, 139, 140, 249, 250, 251, 258])
  expect(source.manifest).toContain('id="137"')
  // 5.1 AAC 258 has a higher bitrate than stereo 140, and both stay
  for (const itag of [140, 251, 258]) expect(source.manifest).toContain(`id="${itag}"`)
  for (const itag of [139, 249, 250]) expect(source.manifest).not.toContain(`id="${itag}"`)
})

it.each([
  ['a screen without HDR', false, [248]],
  ['a screen with HDR', true, [337, 248]],
])('plays on %s only the pictures that it shows, and keeps them all for a download', async (_, matches, shown) => {
  vi.stubGlobal('matchMedia', () => ({ matches }))
  vi.stubGlobal('MediaSource', { isTypeSupported: () => true })
  const range = { initRange: { start: '0', end: '265' }, indexRange: { start: '266', end: '900' }, approxDurationMs: '120000' }
  const vodResponse = {
    playabilityStatus: { status: 'OK' },
    videoDetails: { videoId: 'vod-hdr', title: 'HDR VOD', lengthSeconds: '120', isLive: false },
    streamingData: {
      serverAbrStreamingUrl: 'https://rr1.googlevideo.com/videoplayback?id=4',
      adaptiveFormats: [
        {
          itag: 337,
          mimeType: 'video/webm; codecs="vp09.02.51.10.01.09.16.09.00"',
          bitrate: 20_000_000,
          width: 3840,
          height: 2160,
          fps: 60,
          qualityLabel: '2160p60 HDR',
          colorInfo: { transferCharacteristics: 'TRANSFER_CHARACTERISTICS_SMPTEST2084' },
          ...range,
        },
        {
          itag: 248,
          mimeType: 'video/webm; codecs="vp9"',
          bitrate: 2_500_000,
          width: 1920,
          height: 1080,
          fps: 30,
          qualityLabel: '1080p',
          ...range,
        },
        { itag: 251, mimeType: 'audio/webm; codecs="opus"', bitrate: 137_000, audioQuality: 'AUDIO_QUALITY_MEDIUM', ...range },
      ],
    },
    playerConfig: { mediaCommonConfig: { mediaUstreamerRequestConfig: { videoPlaybackUstreamerConfig: 'config' } } },
  }
  vi.stubGlobal('fetch', async () => new Response(`<script>var ytInitialPlayerResponse = ${JSON.stringify(vodResponse)};</script>`))
  const { getSabrSource } = await import('../../../src/frame/innertube')
  const source = await getSabrSource('vod-hdr')
  expect(source.playbackFormats.map(format => ({ itag: format.itag, fps: format.fps, hdr: format.hdr }))).toEqual([
    { itag: 337, fps: 60, hdr: true },
    { itag: 248, fps: 30, hdr: undefined },
    { itag: 251, fps: undefined, hdr: undefined },
  ])
  expect([337, 248].filter(itag => source.manifest.includes(`id="${itag}"`))).toEqual(shown)
  const { createSabrSession } = await import('../../../src/frame/sabr')
  expect(createSabrSession(source).videoFormats.map(({ itag }) => itag)).toEqual(shown)
})

it('parses post-live DVR VOD streams with rangeless targetDurationSec formats without failing decipher (APP-1439)', async () => {
  const postLiveDvrResponse = {
    playabilityStatus: { status: 'OK' },
    videoDetails: {
      videoId: 'Q6xL2cBzi2M',
      title: 'Post-live DVR stream',
      lengthSeconds: '18396',
      isLiveContent: true,
      isPostLiveDvr: true,
    },
    streamingData: {
      serverAbrStreamingUrl: 'https://rr7.googlevideo.com/videoplayback?id=postlive',
      adaptiveFormats: [
        {
          itag: 313,
          mimeType: 'video/webm; codecs="vp9"',
          bitrate: 12_016_000,
          width: 3840,
          height: 2160,
          fps: 30,
          qualityLabel: '2160p',
          targetDurationSec: 5,
        },
        {
          itag: 140,
          mimeType: 'audio/mp4; codecs="mp4a.40.2"',
          bitrate: 144_000,
          audioQuality: 'AUDIO_QUALITY_MEDIUM',
          audioSampleRate: '44100',
          audioChannels: 2,
          targetDurationSec: 5,
        },
      ],
    },
    playerConfig: { mediaCommonConfig: { mediaUstreamerRequestConfig: { videoPlaybackUstreamerConfig: 'config' } } },
  }
  vi.stubGlobal('fetch', async () => new Response(`<script>var ytInitialPlayerResponse = ${JSON.stringify(postLiveDvrResponse)};</script>`))
  const { getSabrSource } = await import('../../../src/frame/innertube')
  const source = await getSabrSource('Q6xL2cBzi2M')
  expect(source.isLive).toBe(false)
  expect(source.durationMs).toBe(18_396_000)
  expect(source.playbackFormats.map(format => format.itag)).toEqual([313, 140])
  expect(source.manifest).toContain('type="static"')
  expect(source.manifest).toContain('duration="5000"')
  expect(source.manifest).toContain('seg=$Number$')
  expect(source.manifest).not.toContain('&amp;n=$Number$')
  expect(source.manifest).toContain('id="313:"')
  expect(source.manifest).toContain('id="140"')
})

it.each([['MESH', true], ['EQUIRECTANGULAR', true], ['RECTANGULAR', false], [undefined, false]])('tells a video to look around in by its pictures: %s', async (projectionType, spherical) => {
  const range = { initRange: { start: '0', end: '265' }, indexRange: { start: '266', end: '900' }, approxDurationMs: '120000' }
  const vodResponse = {
    playabilityStatus: { status: 'OK' },
    videoDetails: { videoId: 'vod-around', title: 'Look around', lengthSeconds: '120', isLive: false },
    streamingData: {
      serverAbrStreamingUrl: 'https://rr1.googlevideo.com/videoplayback?id=5',
      adaptiveFormats: [
        { itag: 137, mimeType: 'video/mp4; codecs="avc1.640028"', bitrate: 4_000_000, width: 1920, height: 1080, qualityLabel: '1080s', projectionType, ...range },
        { itag: 251, mimeType: 'audio/webm; codecs="opus"', bitrate: 137_000, audioQuality: 'AUDIO_QUALITY_MEDIUM', projectionType: 'RECTANGULAR', ...range },
      ],
    },
    playerConfig: { mediaCommonConfig: { mediaUstreamerRequestConfig: { videoPlaybackUstreamerConfig: 'config' } } },
  }
  vi.stubGlobal('fetch', async () => new Response(`<script>var ytInitialPlayerResponse = ${JSON.stringify(vodResponse)};</script>`))
  const { getSabrSource } = await import('../../../src/frame/innertube')
  expect((await getSabrSource('vod-around')).spherical).toBe(spherical)
})
