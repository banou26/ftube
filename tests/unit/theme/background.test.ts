import { describe, expect, it } from 'vite-plus/test'

import {
  ALLOWED_BACKGROUND_IMAGE_MIME_TYPES,
  cloneDefaultPageBackground,
  coercePageBackground,
  computePageBackgroundStyle,
  computePageDimmerOpacity,
  DEFAULT_PAGE_BACKGROUND,
  isPageBackgroundActive,
  MAX_BACKGROUND_IMAGE_BYTES,
  pageBackgroundScopeForPath,
  resolveWatchBackdropLayers,
} from '../../../src/theme/background'
import { detectAllowedImageMime, validateAndDecodeBackgroundImage } from '../../../src/theme/background-storage'

describe('page background model', () => {
  it('defaults to default kind with browsing enabled and watch opt-in disabled', () => {
    const bg = cloneDefaultPageBackground()
    expect(bg.kind).toBe('default')
    expect(bg.applyToBrowsing).toBe(true)
    expect(bg.applyToWatch).toBe(false)
    expect(bg.dimmer).toBe(40)
    expect(bg.gradientAngle).toBe(135)
    expect(bg.imagePosX).toBe(50)
    expect(bg.imagePosY).toBe(50)
  })

  it('coerces invalid values safely and normalizes colors and bounds', () => {
    const coerced = coercePageBackground({
      kind: 'bogus',
      solidColor: '#abc',
      gradientFrom: 'not-hex',
      gradientTo: '#123456',
      gradientAngle: 720,
      imageId: '  bg-1  ',
      imageName: 'wallpaper.webp',
      imagePosX: -12,
      imagePosY: 140,
      dimmer: 120,
      applyToBrowsing: false,
      applyToWatch: true,
    })
    expect(coerced).toEqual({
      kind: 'default',
      solidColor: '#aabbcc',
      gradientFrom: DEFAULT_PAGE_BACKGROUND.gradientFrom,
      gradientTo: '#123456',
      gradientAngle: 360,
      imageId: 'bg-1',
      imageName: 'wallpaper.webp',
      imagePosX: 0,
      imagePosY: 100,
      dimmer: 100,
      applyToBrowsing: false,
      applyToWatch: true,
    })
  })

  it('resolves route scopes and active state including missing image fallback', () => {
    expect(pageBackgroundScopeForPath('/')).toBe('browsing')
    expect(pageBackgroundScopeForPath('/settings')).toBe('browsing')
    expect(pageBackgroundScopeForPath('/watch')).toBe('watch')
    expect(pageBackgroundScopeForPath('/embed/dQw4w9WgXcQ')).toBe('none')

    const gradientBg = { ...DEFAULT_PAGE_BACKGROUND, kind: 'gradient' as const }
    expect(isPageBackgroundActive(gradientBg, 'browsing')).toBe(true)
    expect(isPageBackgroundActive(gradientBg, 'watch')).toBe(false)
    expect(isPageBackgroundActive({ ...gradientBg, applyToWatch: true }, 'watch')).toBe(true)
    expect(isPageBackgroundActive({ ...gradientBg, applyToBrowsing: false }, 'browsing')).toBe(false)
    expect(isPageBackgroundActive(gradientBg, 'none')).toBe(false)

    const imageBg = { ...DEFAULT_PAGE_BACKGROUND, kind: 'image' as const, imageId: 'bg-1' }
    expect(isPageBackgroundActive(imageBg, 'browsing', 'ready')).toBe(true)
    expect(isPageBackgroundActive(imageBg, 'browsing', 'missing')).toBe(false)
    expect(isPageBackgroundActive(imageBg, 'browsing', 'loading')).toBe(false)
  })

  it('builds safe CSS media declarations and dimmer opacity', () => {
    expect(computePageBackgroundStyle({ ...DEFAULT_PAGE_BACKGROUND, kind: 'solid', solidColor: '#223344' })).toEqual({
      backgroundColor: '#223344',
    })
    expect(computePageBackgroundStyle({
      ...DEFAULT_PAGE_BACKGROUND,
      kind: 'gradient',
      gradientFrom: '#112233',
      gradientTo: '#445566',
      gradientAngle: 210,
    })).toEqual({
      backgroundImage: 'linear-gradient(210deg, #112233, #445566)',
    })
    expect(computePageBackgroundStyle({
      ...DEFAULT_PAGE_BACKGROUND,
      kind: 'image',
      imagePosX: 25,
      imagePosY: 75,
    }, 'blob:https://youtube.fkn.app/abc')).toEqual({
      backgroundImage: 'url("blob:https://youtube.fkn.app/abc")',
      backgroundSize: 'cover',
      backgroundPosition: '25% 75%',
      backgroundRepeat: 'no-repeat',
    })
    expect(computePageBackgroundStyle({ ...DEFAULT_PAGE_BACKGROUND, kind: 'image' }, 'javascript:alert(1)')).toEqual({})
    expect(computePageDimmerOpacity(35)).toBe(0.35)
    expect(computePageDimmerOpacity(150)).toBe(1)
  })

  it('computes shared Watch layer ordering for ambient ON/OFF and full-page vs around', () => {
    const bgWatchOn = { ...DEFAULT_PAGE_BACKGROUND, kind: 'gradient' as const, applyToWatch: true }

    const aroundOn = resolveWatchBackdropLayers({
      background: bgWatchOn,
      imageStatus: 'ready',
      ambientMode: true,
      ambientArea: 'around',
    })
    expect(aroundOn).toEqual({
      pageBackdropActive: true,
      ambientGlowActive: true,
      fullPageAmbient: false,
      seamlessStage: false,
      ambientBarsActive: true,
      layerOrder: ['base', 'page-backdrop', 'ambient-glow', 'content', 'chrome'],
    })

    const fullPageOn = resolveWatchBackdropLayers({
      background: bgWatchOn,
      imageStatus: 'ready',
      ambientMode: true,
      ambientArea: 'full-page',
    })
    expect(fullPageOn).toEqual({
      pageBackdropActive: true,
      ambientGlowActive: true,
      fullPageAmbient: true,
      seamlessStage: true,
      ambientBarsActive: false,
      layerOrder: ['base', 'page-backdrop', 'ambient-glow', 'content', 'chrome'],
    })

    const ambientOff = resolveWatchBackdropLayers({
      background: bgWatchOn,
      imageStatus: 'ready',
      ambientMode: false,
      ambientArea: 'full-page',
    })
    expect(ambientOff).toEqual({
      pageBackdropActive: true,
      ambientGlowActive: false,
      fullPageAmbient: false,
      seamlessStage: false,
      ambientBarsActive: false,
      layerOrder: ['base', 'page-backdrop', 'content', 'chrome'],
    })
  })

  it('detects PNG, JPEG, and WebP headers while rejecting non-raster signatures', () => {
    expect(detectAllowedImageMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('image/png')
    expect(detectAllowedImageMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg')
    expect(detectAllowedImageMime(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]))).toBe('image/webp')
    expect(detectAllowedImageMime(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeUndefined()
  })

  it('validates MIME, empty/oversize bounds, magic bytes, and bitmap decode cleanly', async () => {
    const empty = new Blob([], { type: 'image/png' })
    expect(await validateAndDecodeBackgroundImage(empty)).toEqual({ ok: false, error: 'Selected image file is empty.' })

    const svg = new Blob(['<svg></svg>'], { type: 'image/svg+xml' })
    expect(await validateAndDecodeBackgroundImage(svg)).toEqual({ ok: false, error: 'Choose a PNG, JPEG, or WebP image file.' })

    const fakePng = new Blob(['not png bytes'], { type: 'image/png' })
    expect(await validateAndDecodeBackgroundImage(fakePng)).toEqual({
      ok: false,
      error: 'File does not contain a valid PNG, JPEG, or WebP image.',
    })

    const fakeOversize = {
      type: ALLOWED_BACKGROUND_IMAGE_MIME_TYPES[0],
      size: MAX_BACKGROUND_IMAGE_BYTES + 1,
      slice: () => new Blob([]),
    } as unknown as Blob & { type: string }
    expect(await validateAndDecodeBackgroundImage(fakeOversize)).toEqual({
      ok: false,
      error: 'Image must be 20 MB or smaller.',
    })

    const prevBitmap = (globalThis as { createImageBitmap?: unknown }).createImageBitmap
    let closed = false
    ;(globalThis as { createImageBitmap?: unknown }).createImageBitmap = async () => ({
      width: 4,
      height: 4,
      close: () => {
        closed = true
      },
    })
    try {
      const validHeader = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0])], {
        type: 'IMAGE/PNG',
      })
      expect(await validateAndDecodeBackgroundImage(validHeader)).toEqual({ ok: true, mimeType: 'image/png' })
      expect(closed).toBe(true)
    } finally {
      ;(globalThis as { createImageBitmap?: unknown }).createImageBitmap = prevBitmap
    }
  })
})
