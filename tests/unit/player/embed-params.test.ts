import { describe, expect, it } from 'vite-plus/test'

import {
  buildEmbedUrl,
  clampEmbedPlaybackRate,
  embedOrigin,
  formatYoutubeQualityLabel,
  isEmbedPath,
  parseEmbedQuality,
  parseEmbedRoute,
  waitsForPress,
} from '../../../src/player/embed-params'

describe('isEmbedPath and embedOrigin', () => {
  it('matches /embed and /embed/:id paths cleanly', () => {
    expect(isEmbedPath('/embed')).toBe(true)
    expect(isEmbedPath('/embed/')).toBe(true)
    expect(isEmbedPath('/embed/dQw4w9WgXcQ')).toBe(true)
    expect(isEmbedPath('/embed/videoseries/')).toBe(true)
    expect(isEmbedPath('/embed/a/b')).toBe(false)
    expect(isEmbedPath('/watch')).toBe(false)
    expect(isEmbedPath('/embedded')).toBe(false)
  })

  it('escapes .sdbx.app and .sdbx.localhost sandbox origins back to ftube.fkn.app and preserves normal origins', () => {
    expect(embedOrigin('https://ftube.fkn.app')).toBe('https://ftube.fkn.app')
    expect(embedOrigin('https://youtube.fkn.app')).toBe('https://youtube.fkn.app')
    expect(embedOrigin('http://localhost:4173')).toBe('http://localhost:4173')
    expect(embedOrigin('https://sdbx.app')).toBe('https://ftube.fkn.app')
    expect(embedOrigin('https://0xabc123.sdbx.app')).toBe('https://ftube.fkn.app')
    expect(embedOrigin('https://sub.domain.SDBX.APP')).toBe('https://ftube.fkn.app')
    expect(embedOrigin('http://ftube.sdbx.localhost:4561')).toBe('https://ftube.fkn.app')
    expect(embedOrigin('null')).toBe('https://ftube.fkn.app')
    expect(embedOrigin('javascript:alert(1)')).toBe('https://ftube.fkn.app')
    expect(clampEmbedPlaybackRate(0.1)).toBe(0.25)
    expect(clampEmbedPlaybackRate(10)).toBe(4)
  })
})

describe('waitsForPress', () => {
  const waits = (path: string) => waitsForPress(new URL(path, 'https://ftube.fkn.app'))

  it('is true of each embed that shows a play button first', () => {
    const paths = ['/embed/aqz-KE-bpKQ', '/embed/videoseries?list=PLTEST1', '/embed?v=aqz-KE-bpKQ', '/embed/aqz-KE-bpKQ?autoplay=0&enablejsapi=1&controls=0']
    expect(paths.filter(path => !waits(path))).toEqual([])
  })

  it('is false of one that plays by itself or shows nothing of FTube, and of every other page', () => {
    const paths = ['/embed/aqz-KE-bpKQ?autoplay=1', '/embed/aqz-KE-bpKQ?ui=0', '/embed/aqz-KE-bpKQ?chromeless=1', '/watch?v=aqz-KE-bpKQ', '/', '/embedded']
    expect(paths.filter(waits)).toEqual([])
  })
})

describe('parseEmbedRoute', () => {
  it('parses the Stub chromeless contract accurately', () => {
    const cfg = parseEmbedRoute(
      '/embed/dQw4w9WgXcQ',
      '?enablejsapi=1&ui=0&fit=cover&autoplay=1&mute=1&loop=1&playlist=dQw4w9WgXcQ&controls=0&disablekb=1&iv_load_policy=3&rel=0&playsinline=1&origin=https%3A%2F%2Fstub.fkn.app',
    )
    expect(cfg).toEqual({
      videoId: 'dQw4w9WgXcQ',
      playlist: ['dQw4w9WgXcQ'],
      autoplay: true,
      mute: true,
      controls: false,
      chromeless: true,
      disableKeyboard: true,
      loop: true,
      allowFullscreen: false,
      allowPip: false,
      showAnnotations: false,
      modestBranding: true,
      rel: 0,
      color: 'red',
      playsInline: true,
      enableJsApi: true,
      origin: 'https://stub.fkn.app',
      fit: 'cover',
      background: 'black',
      sponsorBlock: false,
      ambientMode: false,
      showTitle: false,
    })
  })

  it('supports chromeless aliases (chromeless=1 and hideui=1) and respects explicit disablekb=0', () => {
    const viaChromeless = parseEmbedRoute('/embed/abc123', '?chromeless=1&controls=1&fs=1&pip=1&title=1&ambient=1&sponsorblock=1&iv_load_policy=1&disablekb=0')
    expect(viaChromeless.chromeless).toBe(true)
    expect(viaChromeless.controls).toBe(false)
    expect(viaChromeless.allowFullscreen).toBe(false)
    expect(viaChromeless.allowPip).toBe(false)
    expect(viaChromeless.showTitle).toBe(false)
    expect(viaChromeless.showAnnotations).toBe(false)
    expect(viaChromeless.ambientMode).toBe(false)
    expect(viaChromeless.sponsorBlock).toBe(false)
    expect(viaChromeless.disableKeyboard).toBe(false)

    const viaHideUi = parseEmbedRoute('/embed/abc123', '?hideui=true')
    expect(viaHideUi.chromeless).toBe(true)
    expect(viaHideUi.disableKeyboard).toBe(true)
  })

  it('parses standard YouTube parameters, videoseries, ?v=, start/t/end, and extras', () => {
    const cfg = parseEmbedRoute(
      '/embed/videoseries',
      '?list=PL12345&listType=playlist&index=3&start=12.5&end=45&t=9&cc_load_policy=1&cc_lang_pref=ja&hl=en&color=white&bg=transparent&volume=65&speed=1.5&quality=hd1080&fs=0&pip=0&modestbranding=1&widgetid=7&playsinline=0',
    )
    expect(cfg.videoId).toBeUndefined()
    expect(cfg.list).toBe('PL12345')
    expect(cfg.listType).toBe('playlist')
    expect(cfg.index).toBe(3)
    expect(cfg.start).toBe(12.5)
    expect(cfg.end).toBe(45)
    expect(cfg.ccLoadPolicy).toBe(1)
    expect(cfg.ccLangPref).toBe('ja')
    expect(cfg.hl).toBe('en')
    expect(cfg.color).toBe('white')
    expect(cfg.background).toBe('transparent')
    expect(cfg.volume).toBeCloseTo(0.65)
    expect(cfg.playbackRate).toBe(1.5)
    expect(cfg.quality).toBe(1080)
    expect(cfg.allowFullscreen).toBe(false)
    expect(cfg.allowPip).toBe(false)
    expect(cfg.modestBranding).toBe(true)
    expect(cfg.widgetId).toBe(7)
    expect(cfg.playsInline).toBe(false)
    expect(cfg.showAnnotations).toBe(true)

    const fallbackV = parseEmbedRoute('/embed', '?v=fallback123&t=1m30s&playlist=v1, v2 , ,v3')
    expect(fallbackV.videoId).toBe('fallback123')
    expect(fallbackV.start).toBe(90)
    expect(fallbackV.playlist).toEqual(['v1', 'v2', 'v3'])
  })

  it('rejects invalid index, end <= start, and dangerous origin schemes', () => {
    const cfg = parseEmbedRoute('/embed/vid1', '?index=2&start=30&end=20&origin=javascript:alert(1)&volume=150&rate=99')
    expect(cfg.index).toBeUndefined()
    expect(cfg.end).toBeUndefined()
    expect(cfg.origin).toBeUndefined()
    expect(cfg.volume).toBe(1)
    expect(cfg.playbackRate).toBe(4)
  })
})

describe('buildEmbedUrl and quality helpers', () => {
  it('opts into sharper Auto playback independently of an explicit quality', () => {
    const url = new URL(buildEmbedUrl('https://ftube.fkn.app', {
      videoId: 'embedvid001', chromeless: true, preferHighQuality: true, quality: 360,
    }))
    expect(url.searchParams.get('preferHighQuality')).toBe('1')
    expect(parseEmbedRoute(url.pathname, url.search)).toMatchObject({ preferHighQuality: true, quality: 360 })
    expect(parseEmbedRoute(url.pathname, '?preferHighQuality=true').preferHighQuality).toBe(true)
    for (const value of ['', '0', 'false', 'other']) {
      expect(parseEmbedRoute(url.pathname, '?preferHighQuality=' + value).preferHighQuality).toBeUndefined()
    }
    expect(buildEmbedUrl(url.origin, { preferHighQuality: false })).toBe(url.origin + '/embed')
  })

  it('builds minimal clean URLs and omits defaults', () => {
    expect(buildEmbedUrl('https://ftube.fkn.app', { videoId: 'dQw4w9WgXcQ' }))
      .toBe('https://ftube.fkn.app/embed/dQw4w9WgXcQ')
    expect(buildEmbedUrl('https://youtube.fkn.app', { videoId: 'dQw4w9WgXcQ' }))
      .toBe('https://youtube.fkn.app/embed/dQw4w9WgXcQ')

    expect(buildEmbedUrl('https://0xfeed.sdbx.app', {
      videoId: 'dQw4w9WgXcQ',
      chromeless: true,
      fit: 'cover',
      autoplay: true,
      mute: true,
      loop: true,
      playlist: ['dQw4w9WgXcQ'],
      enableJsApi: true,
      start: 0.5,
      end: 10,
    })).toBe(
      'https://ftube.fkn.app/embed/dQw4w9WgXcQ?ui=0&autoplay=1&mute=1&loop=1&playlist=dQw4w9WgXcQ&start=0.5&end=10&enablejsapi=1&fit=cover',
    )

    expect(buildEmbedUrl('http://localhost:4173', { list: 'PL99', index: 2 }))
      .toBe('http://localhost:4173/embed/videoseries?list=PL99&index=2')
  })

  it('maps between quality heights and YouTube quality labels', () => {
    expect(parseEmbedQuality('hd720')).toBe(720)
    expect(parseEmbedQuality('hd1080')).toBe(1080)
    expect(parseEmbedQuality('720p')).toBe(720)
    expect(parseEmbedQuality('default')).toBe('auto')
    expect(parseEmbedQuality('auto')).toBe('auto')
    expect(formatYoutubeQualityLabel(720)).toBe('hd720')
    expect(formatYoutubeQualityLabel(1080)).toBe('hd1080')
    expect(formatYoutubeQualityLabel('auto')).toBe('auto')
  })
})
