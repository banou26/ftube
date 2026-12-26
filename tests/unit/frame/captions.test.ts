import type { AudioTrack } from '../../../src/frame/protocol'

import { YTNodes } from 'youtubei.js'
import { describe, expect, it } from 'vite-plus/test'

import { captionControlCopy, captionLabel, captionToTurnOn, COMMON_CAPTION_LANGUAGES, defaultTrack, detectVideoLanguage, json3ToWebVtt, languageMatches, normalizeLanguageCode, ORIGINAL_VOICE, parseCaptionTracks, parseJson3, parseTranslationLanguages, preferredCaption, preferredTrack, preferredVoice, signedTextUrl, startingCaption, timedTextUrl } from '../../../src/frame/captions'
import answers from '../fixtures/caption-advice.json'

// YouTube's ids end in what made the voice: 4 is the creator's own, 3 a dub, 10 an automatic one
const voice = (id: string): AudioTrack => {
  const [language, made] = id.split('.')
  return { id, label: id, language, original: made === '4', autoDubbed: made === '10', hasDrc: false }
}

// youtubei.js parses `name` into a Text node, so the label arrives as an object
const TRACKLIST = {
  caption_tracks: [
    {
      base_url: 'https://www.youtube.com/api/timedtext?v=abc&lang=en&signature=sig&fmt=srv3',
      name: { text: 'English' },
      vss_id: '.en',
      language_code: 'en',
      is_translatable: true,
    },
    {
      base_url: 'https://www.youtube.com/api/timedtext?v=abc&lang=en&kind=asr&signature=sig',
      name: { text: 'English (auto-generated)' },
      vss_id: 'a.en',
      language_code: 'en',
      kind: 'asr',
      is_translatable: true,
    },
    {
      base_url: 'https://www.youtube.com/api/timedtext?v=abc&lang=fr&signature=sig',
      name: { text: 'French' },
      vss_id: '.fr',
      language_code: 'fr',
      is_translatable: true,
    },
  ],
}

describe('parseCaptionTracks', () => {
  it('keeps the address inside the frame and publishes the rest', () => {
    const tracks = parseCaptionTracks(TRACKLIST)
    expect(tracks).toHaveLength(3)
    expect(tracks[0]).toMatchObject({ id: '.en', languageCode: 'en', label: 'English', auto: false })
    expect(tracks[0]!.url).toContain('timedtext')
  })

  it('marks generated tracks', () => {
    const tracks = parseCaptionTracks(TRACKLIST)
    expect(tracks[1]!.auto).toBe(true)
    expect(tracks[0]!.auto).toBe(false)
  })

  it('drops entries that cannot be addressed or named', () => {
    const tracks = parseCaptionTracks({
      caption_tracks: [
        { name: { text: 'No URL' }, vss_id: '.en', language_code: 'en' },
        { base_url: 'https://x/t', name: { text: 'No language' }, vss_id: '.x' },
      ],
    })
    expect(tracks).toHaveLength(0)
  })

  it('synthesizes an id when the response carries none, and never repeats one', () => {
    const tracks = parseCaptionTracks({
      caption_tracks: [
        { base_url: 'https://x/1', name: { text: 'English' }, language_code: 'en' },
        { base_url: 'https://x/2', name: { text: 'English auto' }, language_code: 'en', kind: 'asr' },
        { base_url: 'https://x/3', name: { text: 'Duplicate' }, language_code: 'en' },
      ],
    })
    expect(tracks.map((track) => track.id)).toStrictEqual(['.en', 'a.en'])
  })

  it('falls back to the language code when the track is unnamed', () => {
    const tracks = parseCaptionTracks({
      caption_tracks: [{ base_url: 'https://x/1', language_code: 'pt-BR' }],
    })
    expect(tracks[0]!.label).toBe('pt-BR')
  })

  it('returns nothing for a response with no captions at all', () => {
    expect(parseCaptionTracks(undefined)).toStrictEqual([])
    expect(parseCaptionTracks({})).toStrictEqual([])
  })
})

describe('preferredTrack', () => {
  const tracks = parseCaptionTracks(TRACKLIST)

  it('prefers an authored track over a generated one in the same language', () => {
    expect(preferredTrack(tracks, 'en')?.id).toBe('.en')
  })

  it('matches a base language against a regional track', () => {
    const regional = parseCaptionTracks({
      caption_tracks: [{ base_url: 'https://x/1', name: { text: 'English (UK)' }, vss_id: '.en-GB', language_code: 'en-GB' }],
    })
    expect(preferredTrack(regional, 'en')?.id).toBe('.en-GB')
  })

  it('shows nothing rather than a language the viewer never asked for', () => {
    expect(preferredTrack(tracks, 'de')).toBeUndefined()
  })

  it('falls back to the first authored track when no language is stored', () => {
    expect(preferredTrack(tracks, undefined)?.id).toBe('.en')
  })

  it('has nothing to pick from an empty list', () => {
    expect(preferredTrack([], 'en')).toBeUndefined()
  })
})

// dQw4w9WgXcQ's captions as youtube.com answered a signed-out viewer (recorded 2026-11-10): ON_RECOMMENDED with the
// Japanese track for a Japanese browser, OFF_RECOMMENDED for an English one
const recorded = (viewer: keyof typeof answers) =>
  parseCaptionTracks(new YTNodes.PlayerCaptionsTracklist(answers[viewer].playerCaptionsTracklistRenderer))

describe('the track YouTube recommends', () => {
  it('is the default track of an answer that recommends captions on', () => {
    const tracks = recorded('japaneseViewer')
    expect(tracks.filter((track) => track.recommended).map((track) => track.id)).toStrictEqual(['.ja'])
  })

  it('is none when the answer recommends captions off', () => {
    expect(recorded('englishViewer').some((track) => track.recommended)).toBe(false)
  })

  it('starts a video with nothing chosen on the recommended track', () => {
    expect(startingCaption(recorded('japaneseViewer'), [], { captionsEnabled: false }, 'ja-JP')?.trackId).toBe('.ja')
    expect(startingCaption(recorded('englishViewer'), [], { captionsEnabled: false }, 'en-US')).toBeUndefined()
  })

  it('keeps captions off once a person turned them off', () => {
    expect(startingCaption(recorded('japaneseViewer'), [], { captionsChosen: true, captionsEnabled: false }, 'ja-JP')).toBeUndefined()
  })

  it('shows the language a person turned on, whatever YouTube recommends', () => {
    const choice = { captionsChosen: true, captionsEnabled: true, captionsLanguage: 'en' }
    expect(startingCaption(recorded('japaneseViewer'), [], choice, 'ja-JP')?.trackId).toBe('.en')
    expect(startingCaption(recorded('englishViewer'), [], choice, 'en-US')?.trackId).toBe('.en')
  })

  it('shows the recommended track when captions were turned on with no language picked', () => {
    const choice = { captionsChosen: true, captionsEnabled: true }
    expect(startingCaption(recorded('japaneseViewer'), [], choice, 'ja-JP')?.trackId).toBe('.ja')
    expect(startingCaption(recorded('japaneseViewer'), [], choice, 'en-US')?.trackId).toBe('.ja')
  })
})

describe('the track captions turn on with', () => {
  // the Japanese answer as it would come recommending captions off: no track is recommended, and the first listed is Spanish
  const adviceOff = structuredClone(answers.japaneseViewer)
  adviceOff.playerCaptionsTracklistRenderer.audioTracks[0]!.captionsInitialState = 'CAPTIONS_INITIAL_STATE_OFF_RECOMMENDED'
  const tracks = parseCaptionTracks(new YTNodes.PlayerCaptionsTracklist(adviceOff.playerCaptionsTracklistRenderer))

  it('is the recommended one when there is one', () => {
    expect(defaultTrack(recorded('japaneseViewer'), 'en-US')?.id).toBe('.ja')
  })

  it("is one in the browser's language when none is recommended", () => {
    expect(defaultTrack(tracks, 'ja-JP')?.id).toBe('.ja')
    expect(defaultTrack(recorded('englishViewer'), 'en-US')?.id).toBe('.en')
  })

  it("is the first listed when the video has none in the browser's language", () => {
    expect(defaultTrack(tracks, 'fr-FR')?.id).toBe('.es-419')
    expect(defaultTrack(tracks, undefined)?.id).toBe('.es-419')
  })
})

describe('timedTextUrl', () => {
  it('pins the format it can read, keeps what authorizes the URL, and adds tlang when translating', () => {
    const url = new URL(timedTextUrl(TRACKLIST.caption_tracks[0]!.base_url))
    expect(url.searchParams.get('fmt')).toBe('json3')
    expect(url.searchParams.get('signature')).toBe('sig')
    expect(url.searchParams.get('lang')).toBe('en')
    expect(url.searchParams.get('tlang')).toBeNull()

    const translated = new URL(timedTextUrl(TRACKLIST.caption_tracks[0]!.base_url, 'fr'))
    expect(translated.searchParams.get('fmt')).toBe('json3')
    expect(translated.searchParams.get('signature')).toBe('sig')
    expect(translated.searchParams.get('tlang')).toBe('fr')
  })
})

describe('Auto-translate helpers', () => {
  const tracks = parseCaptionTracks(TRACKLIST)
  const translations = parseTranslationLanguages({
    translation_languages: [
      { language_code: 'de', language_name: { text: 'German' } },
      { language_code: 'ja', language_name: 'Japanese' },
      { language_code: 'pt-BR' },
      { language_name: { text: 'Missing code' } },
    ],
  })

  it('parses translatable tracks and translation languages', () => {
    expect(tracks.every((track) => track.translatable)).toBe(true)
    expect(translations).toStrictEqual([
      { languageCode: 'de', label: 'German' },
      { languageCode: 'ja', label: 'Japanese' },
      { languageCode: 'pt-BR', label: 'pt-BR' },
    ])
  })

  it('picks a native track first, else Auto-translates a translatable track into a remembered language', () => {
    expect(preferredCaption(tracks, translations, 'fr')).toStrictEqual({ trackId: '.fr' })
    expect(preferredCaption(tracks, translations, 'de')).toStrictEqual({ trackId: '.en', translateTo: 'de' })
    expect(preferredCaption(tracks, translations, 'pt')).toStrictEqual({ trackId: '.en', translateTo: 'pt-BR' })
    expect(preferredCaption(tracks, translations, 'xx')).toBeUndefined()
    expect(startingCaption(tracks, translations, { captionsChosen: true, captionsEnabled: true, captionsLanguage: 'ja' }, 'en-US'))
      .toStrictEqual({ trackId: '.en', translateTo: 'ja' })
    expect(startingCaption(tracks, translations, { captionsChosen: true, captionsEnabled: false, captionsLanguage: 'ja' }, 'en-US'))
      .toBeUndefined()
  })

  it('turns on what was on before, else the language once picked in the menu, else what YouTube recommends', () => {
    const turnOn = (previous?: { trackId: string, translateTo?: string }, picked?: string) => captionToTurnOn(tracks, translations, previous, picked, 'fr-FR')
    expect(turnOn({ trackId: '.en', translateTo: 'ja' }, 'de')).toStrictEqual({ trackId: '.en', translateTo: 'ja' })
    expect(turnOn({ trackId: '.gone' }, 'de')).toStrictEqual({ trackId: '.en', translateTo: 'de' })
    expect(turnOn({ trackId: '.en', translateTo: 'gone' })).toStrictEqual({ trackId: '.fr' })
    // this video has none in the language picked elsewhere
    expect(turnOn(undefined, 'xx')).toStrictEqual({ trackId: '.fr' })
    expect(captionToTurnOn([], translations, undefined, 'de', 'fr-FR')).toBeUndefined()
  })

  it('names translated picks as track >> language', () => {
    expect(captionLabel(tracks, translations, { trackId: '.en' })).toBe('English')
    expect(captionLabel(tracks, translations, { trackId: '.en', translateTo: 'ja' })).toBe('English >> Japanese')
  })

  it('returns consistent accessible labels, tooltip titles, and shortcut hints for caption controls', () => {
    expect(captionControlCopy(false)).toStrictEqual({
      label: 'Turn on captions',
      title: 'Turn on captions (c)',
      shortcut: 'c',
    })
    expect(captionControlCopy(true)).toStrictEqual({
      label: 'Turn off captions',
      title: 'Turn off captions (c)',
      shortcut: 'c',
    })
  })

  it('adds potc, pot and c=WEB to the signed caption address, with optional tlang', () => {
    const plainUrl = new URL(signedTextUrl(TRACKLIST.caption_tracks[0]!.base_url, 'TOKEN'))
    expect(Object.fromEntries(plainUrl.searchParams)).toMatchObject({
      v: 'abc',
      lang: 'en',
      signature: 'sig',
      fmt: 'json3',
      potc: '1',
      pot: 'TOKEN',
      c: 'WEB',
    })
    expect(plainUrl.searchParams.has('tlang')).toBe(false)

    const translated = new URL(signedTextUrl(TRACKLIST.caption_tracks[0]!.base_url, 'TOKEN', 'de'))
    expect(Object.fromEntries(translated.searchParams)).toMatchObject({
      v: 'abc',
      lang: 'en',
      signature: 'sig',
      fmt: 'json3',
      tlang: 'de',
      potc: '1',
      pot: 'TOKEN',
      c: 'WEB',
    })
  })
})

describe('parseJson3', () => {
  it('joins the segments of one event into a single cue', () => {
    const cues = parseJson3(JSON.stringify({
      events: [{ tStartMs: 1_000, dDurationMs: 2_000, segs: [{ utf8: 'Hello ' }, { utf8: 'world' }] }],
    }))
    expect(cues).toStrictEqual([{ startMs: 1_000, endMs: 3_000, text: 'Hello world' }])
  })

  it('drops the window and style events that carry no text', () => {
    const cues = parseJson3(JSON.stringify({
      events: [
        { tStartMs: 0, dDurationMs: 0, id: 1, wpWinPosId: 1 },
        { tStartMs: 0, dDurationMs: 500, segs: [{ utf8: '\n' }] },
        { tStartMs: 1_000, dDurationMs: 500, segs: [{ utf8: 'Real' }] },
      ],
    }))
    expect(cues).toStrictEqual([{ startMs: 1_000, endMs: 1_500, text: 'Real' }])
  })

  it('cuts an overrunning cue at the next one, so a rolling caption shows once', () => {
    const cues = parseJson3(JSON.stringify({
      events: [
        { tStartMs: 0, dDurationMs: 5_000, segs: [{ utf8: 'first' }] },
        { tStartMs: 1_000, dDurationMs: 5_000, segs: [{ utf8: 'first second' }] },
      ],
    }))
    expect(cues.map((cue) => cue.endMs)).toStrictEqual([1_000, 6_000])
  })

  it('drops the append events that re-state the line before them', () => {
    const cues = parseJson3(JSON.stringify({
      events: [
        { tStartMs: 0, dDurationMs: 1_000, segs: [{ utf8: 'hello' }] },
        { tStartMs: 500, dDurationMs: 1_000, aAppend: 1, segs: [{ utf8: 'hello' }] },
      ],
    }))
    expect(cues).toHaveLength(1)
  })

  it('gives a cue with no stated duration the time up to the next one', () => {
    const cues = parseJson3(JSON.stringify({
      events: [
        { tStartMs: 0, segs: [{ utf8: 'first' }] },
        { tStartMs: 2_000, segs: [{ utf8: 'last' }] },
      ],
    }))
    expect(cues[0]!.endMs).toBe(2_000)
    expect(cues[1]!.endMs).toBe(6_000)
  })

  it('orders cues by start time even when the response does not', () => {
    const cues = parseJson3(JSON.stringify({
      events: [
        { tStartMs: 2_000, dDurationMs: 500, segs: [{ utf8: 'second' }] },
        { tStartMs: 0, dDurationMs: 500, segs: [{ utf8: 'first' }] },
      ],
    }))
    expect(cues.map((cue) => cue.text)).toStrictEqual(['first', 'second'])
  })

  it('returns nothing rather than throwing on a body that is not json3', () => {
    expect(parseJson3('<!DOCTYPE html><html>signed out</html>')).toStrictEqual([])
    expect(parseJson3('')).toStrictEqual([])
    expect(parseJson3('{}')).toStrictEqual([])
  })
})

describe('json3ToWebVtt', () => {
  it('writes a header and one block per cue', () => {
    const vtt = json3ToWebVtt(JSON.stringify({
      events: [
        { tStartMs: 0, dDurationMs: 1_500, segs: [{ utf8: 'first' }] },
        { tStartMs: 3_661_000, dDurationMs: 1_000, segs: [{ utf8: 'later' }] },
      ],
    }))
    expect(vtt.startsWith('WEBVTT\n\n')).toBe(true)
    expect(vtt).toContain('00:00:00.000 --> 00:00:01.500\nfirst')
    expect(vtt).toContain('01:01:01.000 --> 01:01:02.000\nlater')
  })

  it('escapes text that WebVTT would otherwise read as markup', () => {
    const vtt = json3ToWebVtt(JSON.stringify({
      events: [{ tStartMs: 0, dDurationMs: 1_000, segs: [{ utf8: '<i>a & b</i> -->' }] }],
    }))
    expect(vtt).toContain('&lt;i&gt;a &amp; b&lt;/i&gt; --&gt;')
    expect(vtt.match(/-->/g)).toHaveLength(1)
  })

  it('is still a valid file when the track has no cues', () => {
    expect(json3ToWebVtt('{}')).toBe('WEBVTT\n')
  })
})

describe('subtitle language preferences and video-language skipping', () => {
  const tracks = parseCaptionTracks(TRACKLIST)
  const translations = parseTranslationLanguages({
    translation_languages: [
      { language_code: 'de', language_name: 'German' },
      { language_code: 'ja', language_name: 'Japanese' },
    ],
  })

  it('exposes common languages, normalizes tags, and matches base vs regional codes', () => {
    expect(COMMON_CAPTION_LANGUAGES).toHaveLength(20)
    expect(normalizeLanguageCode(' pt_br ')).toBe('pt-BR')
    expect(normalizeLanguageCode('ZH_hans_cn')).toBe('zh-Hans-CN')
    expect(normalizeLanguageCode('invalid language!')).toBeUndefined()

    expect(languageMatches('en-US', 'en')).toBe(true)
    expect(languageMatches('en', 'en-US')).toBe(true)
    expect(languageMatches('pt-BR', 'pt-PT')).toBe(false)
    expect(languageMatches('fr', 'de')).toBe(false)
  })

  it('detects video language from the voice it opens in or ASR caption tracks without guessing from a single authored track', () => {
    const voices = [voice('en.3'), voice('ja.4')]
    expect(detectVideoLanguage(voices, tracks)).toBe('ja')
    expect(detectVideoLanguage(voices, tracks, 'en-GB')).toBe('en')
    expect(detectVideoLanguage(voices, tracks, 'fr')).toBe('ja')
    expect(detectVideoLanguage([voice('fr_FR.3')], tracks)).toBe('fr-FR')

    expect(detectVideoLanguage([], tracks)).toBe('en')
    // A single authored subtitle track (e.g. English subs on a Japanese video with untagged audio) must not be guessed as the video's spoken language.
    expect(detectVideoLanguage([], [tracks[2]!])).toBeUndefined()
    expect(detectVideoLanguage([], [tracks[0]!, tracks[2]!])).toBeUndefined()
  })

  it('suppresses automatic subtitles for skipped video languages, overriding captionsEnabled and YouTube recommended', () => {
    const enabledChoice = { captionsChosen: true, captionsEnabled: true, captionsLanguage: 'en', captionsSkipLanguages: ['en', 'fr-FR'] }
    expect(startingCaption(tracks, translations, enabledChoice, 'en-US', 'en-US')).toBeUndefined()
    expect(startingCaption(tracks, translations, enabledChoice, 'en-US', 'fr')).toBeUndefined()

    // Non-matching video language still starts subtitles normally.
    expect(startingCaption(tracks, translations, enabledChoice, 'en-US', 'ja')).toStrictEqual({ trackId: '.en' })

    // Even when captions were never chosen manually, skip list suppresses YouTube recommended tracks.
    const recommendedTracks = parseCaptionTracks(new YTNodes.PlayerCaptionsTracklist(answers.japaneseViewer.playerCaptionsTracklistRenderer))
    expect(startingCaption(
      recommendedTracks,
      [],
      { captionsEnabled: false, captionsSkipLanguages: ['ja'] },
      'en-US',
      'ja-JP',
    )).toBeUndefined()
  })
})

describe('the voice a video plays in', () => {
  const voices = ['en-US.4', 'de-AT.10', 'de-DE.3', 'es.3', 'es-419.3', 'hi.10', 'pt-BR.3'].map(voice)

  it.each([
    ['the creator\'s before one was picked', undefined, 'en-US.4'],
    ['the creator\'s when that was picked', ORIGINAL_VOICE, 'en-US.4'],
    ['the creator\'s where the video has none in the language', 'fr', 'en-US.4'],
    ['the one in the very language', 'es-419', 'es-419.3'],
    ['the one in the language without a region', 'es', 'es.3'],
    ['one of another region', 'pt-PT', 'pt-BR.3'],
    ['a person\'s before an automatic one', 'de', 'de-DE.3'],
    ['an automatic one where it is the only one', 'hi', 'hi.10'],
    ['the creator\'s in its own language', 'en', 'en-US.4'],
  ])('is %s', (_, language, id) => {
    expect(preferredVoice(voices, language)?.id).toBe(id)
  })

  it('is a person\'s where YouTube marks none as the creator\'s', () => {
    expect(preferredVoice([voice('hi.10'), voice('ta.3')], undefined)?.id).toBe('ta.3')
    expect(preferredVoice([voice('hi.10')], ORIGINAL_VOICE)?.id).toBe('hi.10')
    expect(preferredVoice([], 'de')).toBeUndefined()
  })
})
