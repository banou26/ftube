import { describe, expect, it } from 'vite-plus/test'

import {
  resolvePreviewCaptions,
  resolvePreviewQuality,
  summarizeAddOns,
  summarizeCaptions,
  summarizePlaybackOptions,
  summarizePlaybackSpeed,
} from '../../../src/player/playback-preview'
import { DEFAULT_SETTINGS } from '../../../src/settings'

describe('resolvePreviewQuality', () => {
  it('resolves Auto and explicit quality ceilings using real quality display rules', () => {
    expect(resolvePreviewQuality('auto')).toEqual({
      valueLabel: 'Auto',
      detailLabel: 'Auto (1080p)',
      badge: 'HD',
      resolvedHeight: 1080,
      rasterScale: 1,
    })
    expect(resolvePreviewQuality(2160)).toEqual({
      valueLabel: '2160p',
      detailLabel: '2160p',
      badge: '4K',
      resolvedHeight: 2160,
      rasterScale: 1,
    })
    expect(resolvePreviewQuality(360)).toEqual({
      valueLabel: '360p',
      detailLabel: '360p',
      badge: '360p',
      resolvedHeight: 360,
      rasterScale: 0.48,
    })
  })
})

describe('resolvePreviewCaptions', () => {
  it('follows captionsEnabled, preferred language translation, and skip list on spoken en video', () => {
    expect(
      resolvePreviewCaptions({
        captionsEnabled: false,
        captionsLanguage: 'ja',
        captionsSkipLanguages: [],
        browserLanguage: 'en-US',
      }).status,
    ).toBe('off')

    const japanese = resolvePreviewCaptions({
      captionsEnabled: true,
      captionsLanguage: 'ja',
      captionsSkipLanguages: [],
      browserLanguage: 'en-US',
    })
    expect(japanese.status).toBe('on')
    expect(japanese.languageCode).toBe('ja')
    expect(japanese.displayLabel).toBe('English >> Japanese')

    const customPtBr = resolvePreviewCaptions({
      captionsEnabled: true,
      captionsLanguage: 'pt-BR',
      captionsSkipLanguages: [],
      browserLanguage: 'en-US',
    })
    expect(customPtBr.status).toBe('on')
    expect(customPtBr.languageCode).toBe('pt-BR')

    const skippedEn = resolvePreviewCaptions({
      captionsEnabled: true,
      captionsLanguage: 'ja',
      captionsSkipLanguages: ['en-US'],
      browserLanguage: 'en-US',
    })
    expect(skippedEn.status).toBe('skipped')
    expect(skippedEn.cueText).toBe('')
  })
})

describe('playback disclosure summaries', () => {
  it('formats current selections concisely without em/en dashes', () => {
    expect(summarizePlaybackOptions(DEFAULT_SETTINGS)).toBe('Autoplay, Hover preview')
    expect(summarizePlaybackOptions({ ...DEFAULT_SETTINGS, annotations: true, autoChapters: true })).toBe('Autoplay, Hover preview, Annotations, Automatic chapters')
    expect(summarizePlaybackOptions({ ...DEFAULT_SETTINGS, hoverPreview: false })).toBe('Autoplay')
    expect(summarizeAddOns(DEFAULT_SETTINGS)).toBe('Dislikes, SponsorBlock')
    expect(summarizeAddOns({ ...DEFAULT_SETTINGS, deArrow: true })).toBe('Dislikes, SponsorBlock, DeArrow')
    expect(summarizeAddOns({ showDislikes: false, skipSponsors: false, deArrow: false })).toBe('All off')
    expect(summarizePlaybackOptions({
      stableVolume: false,
      autoplay: false,
      hoverPreview: false,
      logoClosesMiniplayer: true,
      annotations: false,
      autoChapters: false,
    })).toBe('Navigation closes miniplayer')
    expect(summarizePlaybackOptions({
      stableVolume: false,
      autoplay: false,
      hoverPreview: false,
      logoClosesMiniplayer: false,
      annotations: false,
      autoChapters: false,
    })).toBe('All off')
    expect(summarizePlaybackSpeed(1, 3)).toBe('1.00x (Normal) · Max 3x')
    expect(summarizePlaybackSpeed(2.5, 2)).toBe('2.00x · Max 2x')
    expect(summarizeCaptions({
      captionsEnabled: true,
      captionsLanguage: 'ja',
      captionsSkipLanguages: ['en'],
    })).toBe('Always on · Japanese (ja) · Skip 1')
  })
})
