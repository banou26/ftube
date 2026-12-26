import type { AudioTrack } from '../../../src/frame/protocol'
import type { Settings } from '../../../src/settings'

import { describe, expect, it } from 'vite-plus/test'

import { keepVoice, planPlayerSettingsSync } from '../../../src/player/settings-sync'
import { DEFAULT_SETTINGS, getSettings } from '../../../src/settings'

const track = (id: string, more: Partial<AudioTrack> = {}): AudioTrack =>
  ({ id, label: id, language: id.split('.')[0], original: false, autoDubbed: false, hasDrc: false, ...more })

describe('keepVoice', () => {
  const tracks = [track('en-US.4', { original: true }), track('de-DE.10', { autoDubbed: true }), track('es.3'), track('und.3', { language: undefined })]

  it('keeps a dub as its language, the creator\'s voice as such, and nothing for one without a language', () => {
    for (const [id, kept] of [['de-DE.10', 'de-DE'], ['es.3', 'es'], ['und.3', 'es'], ['gone.3', 'es'], ['en-US.4', 'original']] as const) {
      keepVoice(tracks, id)
      expect(getSettings().audioLanguage).toBe(kept)
    }
  })
})

describe('planPlayerSettingsSync', () => {
  it('changes the voice with the language for it, and only then', () => {
    const audioTracks = [track('en-US.4', { original: true }), track('de-DE.3')]
    const german = { ...DEFAULT_SETTINGS, audioLanguage: 'de' }
    const voice = (prev: Settings, next: Settings) => planPlayerSettingsSync(prev, next, { hasCaption: false, audioTracks }).audioTrackId
    expect(voice(DEFAULT_SETTINGS, german)).toBe('de-DE.3')
    expect(voice(german, { ...german, audioLanguage: 'original' })).toBe('en-US.4')
    expect(voice(german, { ...german, audioLanguage: 'fr' })).toBe('en-US.4')
    expect(voice(german, { ...german, volume: 0.2 })).toBeUndefined()
    expect(planPlayerSettingsSync(DEFAULT_SETTINGS, german, { hasCaption: false, audioTracks: [] }).audioTrackId).toBeUndefined()
  })

  it('never clears autoMuted on unrelated setting changes', () => {
    const prev = { ...DEFAULT_SETTINGS, volume: 1, muted: false }
    for (const patch of [
      { theater: 'fullscreen' as const },
      { quality: 720 as const },
      { ambientMode: false },
      { playbackRate: 1.5 },
      { captionsEnabled: true },
    ]) {
      const plan = planPlayerSettingsSync(prev, { ...prev, ...patch }, { hasCaption: false })
      expect(plan.clearAutoMuted).toBe(false)
    }

    expect(planPlayerSettingsSync(prev, { ...prev, volume: 0.6 }, { hasCaption: false }).clearAutoMuted).toBe(true)
    expect(planPlayerSettingsSync({ ...prev, muted: true }, { ...prev, muted: false }, { hasCaption: false }).clearAutoMuted).toBe(true)
    expect(planPlayerSettingsSync(prev, { ...prev, volume: 0, muted: true }, { hasCaption: false }).clearAutoMuted).toBe(false)
  })

  it('skips overriding captions when player already applied a manual track pick', () => {
    const off = { ...DEFAULT_SETTINGS, captionsEnabled: false }
    const on = { ...DEFAULT_SETTINGS, captionsEnabled: true, captionsLanguage: 'en' }

    // Player-initiated pick sets hasCaption = true before updateSettings fires: do not override with startingCaption.
    expect(planPlayerSettingsSync(off, on, { hasCaption: true }).captionAction).toBe('none')
    // Player-initiated turn-off sets hasCaption = false before updateSettings fires: no redundant disable call.
    expect(planPlayerSettingsSync(on, off, { hasCaption: false }).captionAction).toBe('none')

    // External Settings toggle while player disagrees still syncs live.
    expect(planPlayerSettingsSync(off, on, { hasCaption: false }).captionAction).toBe('enable-default')
    expect(planPlayerSettingsSync(on, off, { hasCaption: true }).captionAction).toBe('disable')
  })

  it('refreshes captions when external Settings change language or flip the current video skip match, while respecting self-writes and manual overrides', () => {
    const enabledEn = { ...DEFAULT_SETTINGS, captionsEnabled: true, captionsLanguage: 'en', captionsSkipLanguages: [] }
    const enabledFr = { ...enabledEn, captionsLanguage: 'fr' }
    const pair = { ...enabledEn, captionsSecondLanguage: 'fr' }
    expect(planPlayerSettingsSync(enabledEn, pair, { hasCaption: true }).captionAction).toBe('refresh')
    expect(planPlayerSettingsSync(pair, enabledEn, { hasCaption: true }).captionAction).toBe('refresh')
    expect(planPlayerSettingsSync(pair, enabledEn, { hasCaption: true, selfWrite: true }).captionAction).toBe('none')
    const skipFr = { ...enabledEn, captionsSkipLanguages: ['fr'] }
    const skipEn = { ...enabledEn, captionsSkipLanguages: ['en'] }

    expect(planPlayerSettingsSync(enabledEn, enabledFr, { hasCaption: true, videoLanguage: 'ja' }).captionAction).toBe('refresh')
    // Adding an unrelated language (fr) to skip list while playing an 'en' video does NOT disrupt the current video.
    expect(planPlayerSettingsSync(enabledEn, skipFr, { hasCaption: true, videoLanguage: 'en' }).captionAction).toBe('none')
    // Adding/removing the current video's language ('en') refreshes automatically unless manually overridden.
    expect(planPlayerSettingsSync(enabledEn, skipEn, { hasCaption: true, videoLanguage: 'en-US' }).captionAction).toBe('refresh')
    expect(planPlayerSettingsSync(skipEn, enabledEn, { hasCaption: false, videoLanguage: 'en-US' }).captionAction).toBe('refresh')

    // Manual caption picks on this video stay protected against external language or skip list changes.
    expect(planPlayerSettingsSync(enabledEn, skipEn, { hasCaption: true, manualOverride: true, videoLanguage: 'en' }).captionAction).toBe('none')
    expect(planPlayerSettingsSync(enabledEn, enabledFr, { hasCaption: true, selfWrite: true, videoLanguage: 'ja' }).captionAction).toBe('none')

    const disabledEn = { ...enabledEn, captionsEnabled: false }
    expect(planPlayerSettingsSync(disabledEn, { ...disabledEn, captionsSkipLanguages: ['en'] }, { hasCaption: false, videoLanguage: 'en' }).captionAction).toBe('none')
  })

  it('re-syncs active playback rate when maxPlaybackRate changes even if settings.playbackRate stays unchanged', () => {
    const prev = { ...DEFAULT_SETTINGS, playbackRate: 1, maxPlaybackRate: 3 }
    const next = { ...prev, maxPlaybackRate: 2 }
    const plan = planPlayerSettingsSync(prev, next, { hasCaption: false })
    expect(plan.playbackRate).toBe(1)
  })
})
