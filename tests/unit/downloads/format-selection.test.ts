import type { DownloadFormatOption } from '../../../src/frame/protocol'

import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  audioOptions,
  DOWNLOAD_PREFS_STORAGE_KEY,
  isCompatibleVideoFormat,
  pickCompatibleVideoFormatKey,
  pickDefaultAudioFormat,
  pickDefaultVideoFormat,
  readDownloadFormatPreference,
  writeDownloadFormatPreference,
} from '../../../src/downloads/format-selection'

const VIDEO_FORMATS: DownloadFormatOption[] = [
  {
    key: 'av1-2160',
    itag: 401,
    kind: 'video',
    container: 'mp4',
    mimeType: 'video/mp4; codecs="av01.0.12M.08"',
    codec: 'AV1',
    qualityLabel: '2160p',
    height: 2160,
    bitrate: 18_000_000,
    estimatedBytes: 120_000_000,
  },
  {
    key: 'vp9-1440',
    itag: 271,
    kind: 'video',
    container: 'mp4',
    mimeType: 'video/webm; codecs="vp9"',
    codec: 'VP9',
    qualityLabel: '1440p',
    height: 1440,
    bitrate: 8_000_000,
    estimatedBytes: 60_000_000,
  },
  {
    key: 'h264-1080',
    itag: 137,
    kind: 'video',
    container: 'mp4',
    mimeType: 'video/mp4; codecs="avc1.640028"',
    codec: 'H.264',
    qualityLabel: '1080p',
    height: 1080,
    bitrate: 4_500_000,
    estimatedBytes: 32_000_000,
  },
  {
    key: 'h264-720',
    itag: 136,
    kind: 'video',
    container: 'mp4',
    mimeType: 'video/mp4; codecs="avc1.4d401f"',
    codec: 'H.264',
    qualityLabel: '720p',
    height: 720,
    bitrate: 2_200_000,
    estimatedBytes: 18_000_000,
  },
  {
    key: 'h264-480',
    itag: 135,
    kind: 'video',
    container: 'mp4',
    mimeType: 'video/mp4; codecs="avc1.4d401f"',
    codec: 'H.264',
    qualityLabel: '480p',
    height: 480,
    bitrate: 900_000,
    estimatedBytes: 8_000_000,
  },
]

const AUDIO_FORMATS: DownloadFormatOption[] = [
  {
    key: 'opus-251',
    itag: 251,
    kind: 'audio',
    container: 'webm',
    mimeType: 'audio/webm; codecs="opus"',
    codec: 'Opus',
    qualityLabel: '128 kbps',
    bitrate: 128_000,
  },
  {
    key: 'aac-140',
    itag: 140,
    kind: 'audio',
    container: 'm4a',
    mimeType: 'audio/mp4; codecs="mp4a.40.2"',
    codec: 'AAC',
    qualityLabel: '128 kbps',
    bitrate: 129_000,
  },
]

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('download format selection', () => {
  it('picks sensible 1080p compatible MP4/H.264 by default instead of 2160p AV1', () => {
    expect(isCompatibleVideoFormat(VIDEO_FORMATS[0]!)).toBe(false)
    expect(isCompatibleVideoFormat(VIDEO_FORMATS[2]!)).toBe(true)

    expect(pickDefaultVideoFormat(VIDEO_FORMATS)?.key).toBe('h264-1080')
    expect(pickCompatibleVideoFormatKey(VIDEO_FORMATS)).toBe('h264-1080')
  })

  it('matches active playingHeight with closest compatible H.264 format', () => {
    expect(pickDefaultVideoFormat(VIDEO_FORMATS, { playingHeight: 720 })?.key).toBe('h264-720')
    expect(pickDefaultVideoFormat(VIDEO_FORMATS, { playingHeight: 540 })?.key).toBe('h264-480')
    expect(pickDefaultVideoFormat(VIDEO_FORMATS, { playingHeight: 2160 })?.key).toBe('h264-1080')
    expect(pickCompatibleVideoFormatKey(VIDEO_FORMATS, 720)).toBe('h264-720')
  })

  it('prefers remembered resolution and codec choices over default playingHeight', () => {
    expect(pickDefaultVideoFormat(VIDEO_FORMATS, {
      playingHeight: 1080,
      preference: { maxHeight: 1440, preferCompatibleVideo: false },
    })?.key).toBe('vp9-1440')

    expect(pickDefaultVideoFormat(VIDEO_FORMATS, {
      playingHeight: 1080,
      preference: { maxHeight: 480, preferCompatibleVideo: true },
    })?.key).toBe('h264-480')
  })

  it('picks M4A (AAC) audio by default and honors remembered audio container', () => {
    expect(pickDefaultAudioFormat(AUDIO_FORMATS)?.key).toBe('aac-140')
    expect(pickDefaultAudioFormat(AUDIO_FORMATS, { container: 'webm' })?.key).toBe('opus-251')
  })

  it('keeps a selected quality across voices, falling back within the new voice only', () => {
    const low = { ...AUDIO_FORMATS[0]!, key: '249:en', itag: 249, bitrate: 48_000 }
    const spanish = { ...low, key: '249:es', audioTrackId: 'es', bitrate: 46_000 }
    const high = { ...AUDIO_FORMATS[0]!, key: '251:es', audioTrackId: 'es' }
    const aac = { ...AUDIO_FORMATS[1]!, key: '140:es', audioTrackId: 'es' }
    expect(pickDefaultAudioFormat([high, aac, spanish], low)).toBe(spanish)
    expect(pickDefaultAudioFormat([high, aac], low)).toBe(high)
    expect(pickDefaultAudioFormat([aac], low)).toBe(aac)
    const mp3 = audioOptions([low], 60_000, true).find(item => item.container === 'mp3')!
    expect(pickDefaultAudioFormat(audioOptions([aac], 60_000, true), mp3)).toMatchObject({ container: 'mp3', sourceKey: aac.key })
  })

  it('offers two conversions per voice without treating a converted file as a source', () => {
    const original = AUDIO_FORMATS.map(item => ({ ...item, audioTrackId: 'en', isOriginal: true }))
    const dubbed = { ...AUDIO_FORMATS[1]!, audioTrackId: 'es', key: 'es-aac', isAutoDubbed: true }
    const inputs = [...original, dubbed, { ...dubbed, key: 'ec3', codec: 'ec-3', bitrate: 384_000 }]
    const options = audioOptions(inputs, 60_000, true)
    expect(options).toHaveLength(inputs.length + 4)
    expect(options.slice(0, inputs.length)).toEqual(inputs)
    expect(options.filter(item => item.container === 'mp3').map(item => item.sourceKey)).toEqual(['opus-251', 'es-aac'])
    expect(pickDefaultAudioFormat(options, { container: 'mp3' })).toMatchObject({
      audioTrackId: 'en', mimeType: 'audio/mpeg', bitrate: 192_000, estimatedBytes: 1_440_000,
    })
    expect(pickDefaultAudioFormat(options, { container: 'wav' })).toMatchObject({
      audioTrackId: 'en', mimeType: 'audio/wav', estimatedBytes: 11_520_000,
    })
    expect(pickDefaultAudioFormat(options)?.key).toBe('aac-140')
    expect(audioOptions(inputs, 60_000, false)).toEqual(inputs)
  })

  it('does not default a WebM-only voice to a much larger WAV file', () => {
    const options = audioOptions([AUDIO_FORMATS[0]!], 9_000_000, true)
    expect(pickDefaultAudioFormat(options)?.container).toBe('webm')
    expect(pickDefaultAudioFormat(options, { container: 'wav' })?.estimatedBytes).toBeGreaterThan(1024 ** 3)
    expect(pickDefaultAudioFormat(audioOptions(AUDIO_FORMATS, 0, false), { container: 'mp3' })?.container).toBe('m4a')
  })

  it('persists preferences safely in localStorage and ignores corrupt JSON', () => {
    const map = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => { map.set(key, value) },
    })

    expect(readDownloadFormatPreference()).toEqual({})
    writeDownloadFormatPreference({ maxHeight: 720, preferCompatibleVideo: true })
    writeDownloadFormatPreference({ audioContainer: 'webm' })
    expect(readDownloadFormatPreference()).toEqual({
      maxHeight: 720,
      preferCompatibleVideo: true,
      audioContainer: 'webm',
    })

    for (const audioContainer of ['mp3', 'wav'] as const) {
      writeDownloadFormatPreference({ audioContainer })
      expect(readDownloadFormatPreference().audioContainer).toBe(audioContainer)
    }
    map.set(DOWNLOAD_PREFS_STORAGE_KEY, '{not-json')
    expect(readDownloadFormatPreference()).toEqual({})
  })
})
