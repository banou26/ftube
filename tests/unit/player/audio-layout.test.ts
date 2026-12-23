import type { PlaybackFormat } from '../../../src/frame/protocol'

import { describe, expect, it } from 'vite-plus/test'

import { indexAudioLayouts } from '../../../src/player/audio-layout'

const stereo: PlaybackFormat = {
  key: '140:en', itag: 140, mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 128_000,
  language: 'en', audioTrackId: 'en.4', audioChannels: 2,
}
const six = { ...stereo, key: '258:en', itag: 258, audioChannels: 6 }
const active = { active: true, originalVideoId: '399', videoId: 10, originalAudioId: '140-en.4', channelsCount: 2, language: 'en' }
const other = { ...active, active: false, originalAudioId: '258-en.4', channelsCount: 6 }

describe('audio channel layouts', () => {
  it('leaves single-layout sessions alone even when other languages or DRC use a different count', () => {
    expect(indexAudioLayouts([stereo, { ...six, isDrc: true }, { ...six, audioTrackId: 'es.3' }]).multiple).toBe(false)
    expect(indexAudioLayouts([stereo, six]).multiple).toBe(true)
  })

  it('groups codecs by count and keeps only the active language, Stable Volume state and video', () => {
    const index = indexAudioLayouts([
      stereo, six,
      { ...stereo, key: '251:en', itag: 251, mimeType: 'audio/webm; codecs="opus"' },
      { ...stereo, key: '139:en', itag: 139, audioChannels: 1 },
      { ...stereo, key: '328:en-drc', itag: 328, isDrc: true, audioChannels: 8 },
      { ...stereo, key: '328:fr', itag: 328, language: 'fr', audioTrackId: 'fr.3', audioChannels: 8 },
      { ...stereo, key: '330:en', itag: 330, audioChannels: 12 },
    ])
    const result = index.read([
      other, active,
      { ...other, originalAudioId: '251-en.4', channelsCount: 2 },
      { ...other, originalAudioId: '139-en.4', channelsCount: 1 },
      { ...other, originalAudioId: '328-en.4-drc', channelsCount: 8 },
      { ...other, originalAudioId: '328-fr.3', channelsCount: 8, language: 'fr' },
      { ...other, originalAudioId: '330-en.4', channelsCount: 12, videoId: 20, originalVideoId: '398' },
    ])
    expect(result?.state).toEqual({
      channels: 2,
      layouts: [{ channels: 1, label: 'Mono' }, { channels: 2, label: 'Stereo' }, { channels: 6, label: '6 channels' }],
    })
    expect(result?.choices.get(2)).toEqual({ format: stereo, variant: active })
    expect(result?.choices.get(6)).toEqual({ format: six, variant: other })
  })

  it('requires source and decoder evidence for both the active and alternate counts', () => {
    const index = indexAudioLayouts([stereo, six])
    expect(index.read([active])?.state).toBeUndefined()
    expect(index.read([other])?.state).toBeUndefined()
    expect(index.read([active, { ...other, active: true }])?.state).toBeUndefined()
    expect(index.read([active, { ...other, channelsCount: null }])?.state).toBeUndefined()
    expect(index.read([{ ...active, channelsCount: 1 }, other])?.state).toBeUndefined()
    expect(index.read([active, { ...other, originalAudioId: 'unknown' }])?.state).toBeUndefined()
    for (const count of [undefined, 0, -1, 1.5, Infinity]) {
      const invalid = indexAudioLayouts([stereo, { ...six, audioChannels: count }])
      expect(invalid.read([active, { ...other, channelsCount: count ?? 6 }])?.state).toBeUndefined()
    }
    const ambiguous = indexAudioLayouts([stereo, six, { ...six, key: '258:other' }])
    expect(ambiguous.read([active, other])?.state).toBeUndefined()
  })

  it('matches a sole unnamed track by language and the DASH video id without guessing missing data', () => {
    const formats = [{ ...stereo, audioTrackId: undefined }, { ...six, audioTrackId: undefined }]
    const index = indexAudioLayouts(formats)
    const first = { ...active, originalAudioId: '140', videoId: null }
    const second = { ...other, originalAudioId: '258', videoId: null }
    expect(index.read([first, second])?.state?.channels).toBe(2)
    expect(index.read([first, { ...second, language: 'es' }])?.state).toBeUndefined()
    expect(index.read([{ ...first, originalVideoId: null }, second])?.state).toBeUndefined()
    // with the picture left out no variant names one
    expect(index.read([{ ...first, originalVideoId: null }, { ...second, originalVideoId: null }])?.state?.channels).toBe(2)
    const unrelated = indexAudioLayouts([formats[0]!, { ...formats[1]!, language: 'es' }])
    expect(unrelated.read([first, second])?.state).toBeUndefined()
  })
})
