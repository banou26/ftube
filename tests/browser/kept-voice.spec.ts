import type { Page } from '@playwright/test'
import type { AudioTrack, DownloadFormatOption } from '../../src/frame/protocol'
import type { Settings } from '../../src/settings'

import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { setupShortsRoutes } from './mock-shorts'
import { expect, hideFknNotice, test } from './test'

// YouTube's ids end in what made the voice: 4 is the creator's own, 3 a dub, 10 an automatic one, 2 one that tells what is seen
const voice = (id: string, label: string): AudioTrack => {
  const [language, made] = id.split('.')
  return { id, label, language, original: made === '4', autoDubbed: made === '10', hasDrc: false }
}
const VOICES = [
  voice('en-US.4', 'English (US) original'), voice('de-DE.3', 'German (DE)'), voice('es-US.10', 'Spanish (US)'), voice('en-US.2', 'English (US) descriptive'),
]

const withSettings = (page: Page, settings: Partial<Settings>) => page.addInitScript((settings) => {
  if (window === top) localStorage.setItem('yt-client:settings', JSON.stringify(settings))
}, settings)

const kept = (page: Page) =>
  page.evaluate(() => (JSON.parse(localStorage.getItem('yt-client:settings') ?? '{}') as { audioLanguage?: string }).audioLanguage)

const playing = async (page: Page) => {
  const video = page.locator('video')
  await expect.poll(() => video.evaluate(element => (element as HTMLVideoElement).currentTime), { timeout: 60_000 }).toBeGreaterThan(0)
  return video
}

const pick = async (page: Page, name: RegExp) => {
  await page.locator('[data-player-root]').hover()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('menu', { name: 'Player settings' }).getByRole('menuitem', { name: /^Audio track/ }).click()
  await page.getByRole('menu', { name: 'Audio track' }).getByRole('menuitem', { name }).click()
}

test('a voice picked in the player is kept, and one picked in Settings is heard at once', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page, { audioTracks: VOICES })
  await page.goto('/watch?v=dockvid0001')
  const video = await playing(page)
  expect(await kept(page)).toBeUndefined()
  // the second voice in the creator's own language
  await pick(page, /descriptive$/)
  await expect(video).toHaveAttribute('data-audio-track', 'en-US.2')
  await pick(page, /^German/)
  await expect(video).toHaveAttribute('data-audio-track', 'de-DE.3')
  expect(await kept(page)).toBe('de-DE')

  // it plays on in the miniplayer
  await page.evaluate(() => {
    history.pushState(null, '', '/settings?section=subtitles')
    dispatchEvent(new PopStateEvent('popstate'))
  })
  const language = page.getByRole('combobox', { name: 'Preferred audio language' })
  await expect(language.locator('option:checked')).toHaveText('German (Germany)')
  await language.selectOption('Original')
  await expect(video).toHaveAttribute('data-audio-track', 'en-US.4')
  expect(await kept(page)).toBe('original')
  await language.selectOption('es')
  await expect(video).toHaveAttribute('data-audio-track', 'es-US.10')
})

test('an embed opens in the creator\'s voice whatever was picked here, and keeps its own pick to itself', async ({ page }) => {
  await withSettings(page, { audioLanguage: 'de' })
  await installMockPlayback(page, { audioTracks: VOICES })
  await installEngineHook(page, () => ({
    call: ({ method, args, next }) => {
      if (method === 'openPlayback') Object.assign(window, { openedWith: args[4] })
      return next(...args)
    },
  }))
  await page.goto('/embed/dockvid0001?autoplay=1&mute=1')
  const video = await playing(page)
  expect(await page.evaluate(() => (window as { openedWith?: unknown }).openedWith)).toEqual({ audioLanguage: 'original' })
  await pick(page, /^Spanish/)
  await expect(video).toHaveAttribute('data-audio-track', 'es-US.10')
  expect(await kept(page)).toBe('de')
})

test('a voice picked in a Short is heard in the next one too, which has opened already', async ({ page }) => {
  await setupShortsRoutes(page, { audioTracks: VOICES })
  await page.goto('/shorts/shortvid001')
  const short = (id: string) => page.locator(`[data-short-id="${id}"]`)
  const next = short('shortvid002').locator('video')
  await expect.poll(() => next.evaluate(element => '__mockTimer' in element), { timeout: 60_000 }).toBe(true)
  for (const [name, id] of [[/descriptive$/, 'en-US.2'], [/^German/, 'de-DE.3']] as const) {
    await short('shortvid001').getByRole('button', { name: 'More options', exact: true }).click()
    await page.getByRole('menuitem', { name: /^Audio Track/ }).click()
    await page.getByRole('menu', { name: 'Audio track' }).getByRole('menuitem', { name }).click()
    await expect(short('shortvid001').locator('video')).toHaveAttribute('data-audio-track', id)
  }
  await expect(next).toHaveAttribute('data-audio-track', 'de-DE.3')
  expect(await kept(page)).toBe('de-DE')
})

test('Video and Audio share the chosen language and group qualities by format', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await hideFknNotice(page)
  await withSettings(page, { audioLanguage: 'de' })
  await installMockPlayback(page, { audioTracks: VOICES })
  const audioFormats = VOICES.flatMap(track =>
    (track.autoDubbed ? [140] : [251, 140, 249]).map((itag): DownloadFormatOption => ({
      key: `${itag}:${track.id}`, itag, kind: 'audio', container: itag === 140 ? 'm4a' : 'webm',
      mimeType: itag === 140 ? 'audio/mp4; codecs="mp4a.40.2"' : 'audio/webm; codecs="opus"', codec: itag === 140 ? 'AAC' : 'Opus',
      qualityLabel: itag === 249 ? '48 kbps' : '128 kbps', bitrate: itag === 249 ? 48_000 : 128_000,
      audioTrackId: track.id, audioTrackName: track.label, language: track.language, isOriginal: track.original, isAutoDubbed: track.autoDubbed,
    })))
  const videoFormats = [720, 480].flatMap(height =>
    ['H.264', 'AV1'].map((codec): DownloadFormatOption => ({
      key: `${codec}:${height}`, itag: height, kind: 'video', container: 'mp4', mimeType: 'video/mp4',
      codec, qualityLabel: `${height}p`, height, bitrate: 1_000_000,
    })))
  await installEngineHook(page, formats => ({
    call: ({ method, args, next }) => method === 'downloadFormats'
      ? { videoId: args[0], durationMs: 180_000, isLive: false, ...formats }
      : next(...args),
  }), { audioFormats, videoFormats })
  await page.goto('/watch?v=dockvid0001')
  await page.getByRole('button', { name: 'Download', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Download' })
  const language = dialog.getByLabel('Audio language')
  const video = dialog.getByLabel('Video quality')
  const audio = dialog.getByLabel('Audio format')
  await expect(language.locator('option:checked')).toHaveText('German (DE)')
  await expect(video.locator('optgroup')).toHaveCount(2)
  await expect(video.locator('optgroup[label="H.264"] option')).toHaveText([/^720p.*Most compatible/, /^480p/])
  const spaceAboveActions = () => dialog.evaluate(panel =>
    panel.querySelector('.dl-actions')!.getBoundingClientRect().top - panel.querySelector('.dl-options')!.getBoundingClientRect().bottom)
  expect(await spaceAboveActions()).toBeGreaterThanOrEqual(0)
  await video.selectOption('AV1:480')
  await language.selectOption('en-US.2')
  await dialog.getByRole('tab', { name: 'Audio' }).click()
  await expect(language).toHaveValue('en-US.2')
  await expect(audio).toHaveValue('140:en-US.2')
  expect(await spaceAboveActions()).toBeGreaterThanOrEqual(0)
  await expect(audio.locator('optgroup[label="WEBM"] option')).toHaveText([/128 kbps/, /48 kbps/])
  await expect(audio.locator('optgroup[label="M4A"] option')).toHaveCount(1)
  await expect(audio).not.toContainText(/German|English|Spanish/)
  await audio.selectOption('249:en-US.2')
  await language.selectOption('de-DE.3')
  await expect(audio).toHaveValue('249:de-DE.3')
  await language.selectOption('es-US.10')
  await expect(audio).toHaveValue('140:es-US.10')
  await expect(audio.locator('optgroup[label="WEBM"]')).toHaveCount(0)
  await dialog.getByRole('tab', { name: /Video/ }).click()
  await expect(language).toHaveValue('es-US.10')
  await expect(video).toHaveValue('AV1:480')
  expect(await kept(page)).toBe('de')
})

for (const [what, address] of [['video', '/watch?v=dockvid0001'], ['Short', '/shorts/shortvid001']] as const) {
  test(`a ${what} heard in a dub starts without captions where that language needs none`, async ({ page }) => {
    const captions = { captionsChosen: true, captionsEnabled: true, captionsLanguage: 'en', audioLanguage: 'de' }
    await (what === 'Short' ? setupShortsRoutes : installMockPlayback)(page, { audioTracks: VOICES })
    for (const [skipped, captioned] of [['en', 1], ['de', 0]] as const) {
      await withSettings(page, { ...captions, captionsSkipLanguages: [skipped] })
      await page.goto(address)
      const video = page.locator('video').first()
      await expect.poll(() => video.evaluate(element => (element as HTMLVideoElement).currentTime), { timeout: 60_000 }).toBeGreaterThan(0)
      await expect(page.locator('video[data-caption-track="en-cap"]')).toHaveCount(captioned)
    }
  })
}
