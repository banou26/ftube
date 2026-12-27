import { describe, expect, it } from 'vite-plus/test'

import { captionLabel, captionToTurnOn, combineCues, parseJson3, startingCaption, toWebVtt } from '../../../src/frame/captions'

const cue = (startMs: number, endMs: number, text: string) => ({ startMs, endMs, text })
const tracks = [
  { id: '.ja', label: 'Japanese', languageCode: 'ja', translatable: true, auto: false },
  { id: '.en', label: 'English', languageCode: 'en', translatable: true, auto: false },
]
const translations = [
  { languageCode: 'fr', label: 'French' },
  { languageCode: 'en', label: 'English' },
]
const choice = { captionsChosen: true, captionsEnabled: true, captionsLanguage: 'ja', captionsSecondLanguage: 'en' }

describe('a second subtitle language', () => {
  it('changes both lines together at a shared boundary after a split sentence', () => {
    const original = [cue(0, 400, 'Good night'), cue(400, 600, 'Bye')]
    const translated = [cue(0, 200, 'Buenas'), cue(200, 400, 'noches'), cue(400, 700, 'Adiós')]
    expect(combineCues(original, translated)).toEqual([
      cue(0, 200, 'Good night\nBuenas'), cue(200, 400, 'Good night\nnoches'),
      cue(400, 600, 'Bye\nAdiós'), cue(600, 700, 'Adiós'),
    ])
  })

  it('cuts rolling captions before pairing them and never fills a pause', () => {
    const parse = (cues: [number, number, string][]) => parseJson3(JSON.stringify({
      events: cues.map(([tStartMs, dDurationMs, utf8]) => ({ tStartMs, dDurationMs, segs: [{ utf8 }] })),
    }))
    const a = parse([[0, 300, 'Ha'], [100, 300, 'Ha'], [400, 100, 'Ha'], [700, 200, 'Ha']])
    const b = parse([[0, 500, 'Ha'], [200, 100, 'Oh'], [700, 100, 'Ha'], [900, 100, 'Ha']])
    expect(combineCues(a, b)).toEqual([
      cue(0, 200, 'Ha'), cue(200, 300, 'Ha\nOh'), cue(300, 500, 'Ha'), cue(700, 1000, 'Ha'),
    ])
  })

  it('cuts on both sets of boundaries, preserving gaps and whichever line is available', () => {
    const originals = [cue(0, 1200, 'One'), cue(1200, 2000, 'Two')]
    const translated = [cue(500, 1500, 'Un'), cue(1800, 2400, 'Deux')]
    expect(combineCues(originals, translated)).toEqual([
      cue(0, 500, 'One'), cue(500, 1200, 'One\nUn'), cue(1200, 1500, 'Two\nUn'),
      cue(1500, 1800, 'Two'), cue(1800, 2000, 'Two\nDeux'), cue(2000, 2400, 'Deux'),
    ])
    expect(originals[0]).toEqual(cue(0, 1200, 'One'))
  })

  it('joins adjacent repeated text without extending it through silence, and escapes both lines only once', () => {
    const same = [cue(0, 200, 'OK'), cue(200, 400, 'OK'), cue(700, 800, 'OK')]
    expect(combineCues(same, [cue(100, 500, 'OK')])).toEqual([cue(0, 500, 'OK'), cue(700, 800, 'OK')])
    expect(combineCues([], [])).toEqual([])
    expect(combineCues([], same)).toEqual([cue(0, 400, 'OK'), cue(700, 800, 'OK')])
    expect(toWebVtt(combineCues([cue(20, 100, 'A & B')], [cue(20, 100, '<two>')])))
      .toContain('00:00:00.020 --> 00:00:00.100\nA &amp; B\n&lt;two&gt;')
  })

  it('opens, labels and toggles a saved pair without changing ordinary Auto-translate', () => {
    const pair = { trackId: '.ja', translateTo: 'en', withOriginal: true }
    expect(startingCaption(tracks, translations, choice, 'fr')).toEqual(pair)
    expect(captionLabel(tracks, translations, pair)).toBe('Japanese + English')
    expect(captionToTurnOn(tracks, translations, undefined, 'ja', 'fr', 'en')).toEqual(pair)
    expect(captionLabel(tracks, translations, { trackId: '.ja', translateTo: 'fr' })).toBe('Japanese >> French')
    expect(startingCaption(tracks, translations, { ...choice, captionsSkipLanguages: ['ja'] }, 'fr', 'ja')).toBeUndefined()
    expect(startingCaption(tracks, translations, { ...choice, captionsEnabled: false }, 'fr')).toBeUndefined()
  })

  it('uses the spoken language when the previous original is missing, even with an authored second track', () => {
    const korean = { ...tracks[0]!, id: 'a.ko', languageCode: 'ko', auto: true }
    const available = [tracks[1]!, korean]
    const pick = { trackId: 'a.ko', translateTo: 'en', withOriginal: true }
    expect(startingCaption(available, translations, choice, 'en', 'ko')).toEqual(pick)
    expect(startingCaption(available, translations, { ...choice, captionsLanguage: undefined }, 'en', 'ko')).toEqual(pick)
    expect(captionToTurnOn(available, translations, undefined, 'ja', 'en', 'en', 'ko')).toEqual(pick)
  })

  it('uses a translatable version of the same original when needed', () => {
    const plain = { ...tracks[0]!, translatable: false }
    const auto = { ...tracks[0]!, id: 'a.ja', auto: true }
    expect(startingCaption([plain, auto], translations, choice, 'en')).toEqual({ trackId: '.ja', translateTo: 'en', withOriginal: true })
  })

  it('restores and names a pair of published tracks without Auto-translate', () => {
    const published = tracks.map(track => ({ ...track, translatable: false }))
    const pair = { trackId: '.ja', translateTo: 'en', withOriginal: true }
    expect(startingCaption(published, [], choice, 'en')).toEqual(pair)
    expect(captionToTurnOn(published, [], pair, undefined, 'en')).toEqual(pair)
    expect(captionLabel(published, [], pair)).toBe('Japanese + English')
  })

  it('falls back to the source when translation is unavailable or would duplicate it', () => {
    expect(startingCaption([tracks[0]!], [], choice, 'en')).toEqual({ trackId: '.ja' })
    expect(startingCaption([tracks[1]!], translations, choice, 'en')).toEqual({ trackId: '.en' })
    expect(startingCaption([{ ...tracks[0]!, translatable: false }], translations, choice, 'ja')).toEqual({ trackId: '.ja' })
  })

  it('restores the exact language variant even when a generic translation comes first', () => {
    const languages = [...translations, { languageCode: 'en-GB', label: 'English (UK)' }]
    const saved = { ...choice, captionsSecondLanguage: 'en-GB' }
    expect(startingCaption(tracks, languages, saved, 'fr')).toEqual({ trackId: '.ja', translateTo: 'en-GB', withOriginal: true })
    expect(startingCaption(tracks, translations, saved, 'fr')).toEqual({ trackId: '.ja', translateTo: 'en', withOriginal: true })
  })
})
