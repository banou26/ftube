import type { Page } from '@playwright/test'

import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { expect, test } from './test'

/** `test` as a visitor whose browser is in French. `locale` reaches the page alone: its worker has the browser's language. */
const frenchTest = test.extend<object, object>({
  locale: async ({}, use) => { await use('fr-FR') },
  browser: [async ({ playwright, browserName, headless, launchOptions }, use) => {
    const browser = await playwright[browserName].launch({ ...launchOptions, headless, args: [...(launchOptions.args ?? []), '--accept-lang=fr-FR'] })
    await use(browser)
    await browser.close()
  }, { scope: 'worker' }],
})

const FRENCH = { dockvid0001: 'Première vidéo', prevvid0002: 'Deuxième vidéo', prevvid0003: 'هل أستطيع تحويل MrBeast إلى شيف محترف؟' }

/** Every list of videos whose titles the page asked for. YouTube knows those of FRENCH. */
const giveFrenchTitles = async (page: Page) => {
  await installEngineHook(page, (titles) => ({
    call: ({ method, args, next }) => {
      if (method !== 'videoTitles') return next(...args)
      const kept = window as { askedTitles?: string[][] }
      ;(kept.askedTitles ??= []).push(args[0] as string[])
      return (args[0] as string[]).flatMap(id => titles[id] ? [{ id, title: titles[id] }] : [])
    },
  }), FRENCH as Record<string, string>)
  return () => page.evaluate(() => (window as { askedTitles?: string[][] }).askedTitles ?? [])
}

const titleOf = (page: Page, id: keyof typeof FRENCH) => page.locator(`[data-kb-card-key="video:${id}"] [data-kb-card-primary]`)

frenchTest('a visitor reads the titles that youtube.com has for their language, and each is asked for once', async ({ page }) => {
  await installMockPlayback(page)
  const asked = await giveFrenchTitles(page)
  await page.goto('/results?search_query=test')
  await expect(titleOf(page, 'dockvid0001')).toHaveText(FRENCH.dockvid0001)
  await expect(titleOf(page, 'prevvid0002')).toHaveText(FRENCH.prevvid0002)
  // what FTube says of a video stays in English
  await expect(page.locator('[data-kb-card-key="video:dockvid0001"]')).toContainText('2d ago')

  await titleOf(page, 'dockvid0001').click()
  await expect(page).toHaveURL(/\/watch\?v=dockvid0001/)
  await expect(titleOf(page, 'prevvid0002')).toHaveText(FRENCH.prevvid0002)
  expect(await asked()).toEqual([['dockvid0001', 'prevvid0002', 'prevvid0003']])
})

test('a visitor in English has them from YouTube\'s first answer', async ({ page }) => {
  await installMockPlayback(page)
  const asked = await giveFrenchTitles(page)
  await page.goto('/results?search_query=test')
  await titleOf(page, 'dockvid0001').click()
  await expect(titleOf(page, 'prevvid0002')).toHaveText('Second Preview Video')
  expect(await asked()).toEqual([])
})

frenchTest('the videos that a creator shows at the end have theirs too', async ({ page }) => {
  await page.addInitScript(() => {
    if (window === top) localStorage.setItem('yt-client:settings', JSON.stringify({ annotations: true }))
  })
  const place = { startMs: 120_000, endMs: 180_000, left: 0.02, width: 0.32, aspectRatio: 1.7777778 }
  await installMockPlayback(page, { endScreen: [
    { ...place, kind: 'video', top: 0.08, title: 'Second Preview Video', videoId: 'prevvid0002' },
    { ...place, kind: 'video', top: 0.52, title: 'A video without a title in French', videoId: 'prevvid0009' },
  ] })
  await giveFrenchTitles(page)
  await page.goto('/watch?v=dockvid0001')
  const video = page.locator('video')
  await expect.poll(() => video.evaluate(player => (player as HTMLVideoElement).currentTime), { timeout: 60_000 }).toBeGreaterThan(1)
  const tiles = page.locator('[data-end-screen="elements"] .tile-title')
  await expect(tiles).toHaveCount(0)
  await video.evaluate((player) => { (player as HTMLVideoElement).currentTime = 130 })
  await expect(tiles).toHaveText([FRENCH.prevvid0002, 'A video without a title in French'])
})

frenchTest('YouTube still names a video, and what its creator wrote below it, in the language of the browser', { tag: '@youtube' }, async ({ page, request }) => {
  const VIDEO = '0e3GPea1Tyg'
  const onYoutube = async (hl: string) => {
    const answer = await request.post('https://www.youtube.com/youtubei/v1/next', { data: { context: { client: { clientName: 'WEB', clientVersion: '2.20261222.01.00', hl } }, videoId: VIDEO } })
    test.skip(!answer.headers()['content-type']?.includes('json'), 'YouTube asks this machine whether a person is there')
    return /"videoPrimaryInfoRenderer":\{"title":\{"runs":\[\{"text":"(.+?)"/.exec(JSON.stringify(await answer.json()))![1]!
  }
  const [french, english] = await Promise.all(['fr', 'en'].map(onYoutube))
  expect(french).not.toBe(english)
  await page.goto(`/watch?v=${VIDEO}`)
  await expect(page.locator('h1.title')).toHaveText(french!, { timeout: 90_000 })
  await expect(page).toHaveTitle(`${french} - FTube`)
  await page.goto(`/results?search_query=${encodeURIComponent(english!)}`)
  await expect(page.locator(`[data-kb-card-key="video:${VIDEO}"] [data-kb-card-primary]`).first()).toHaveText(french!, { timeout: 60_000 })
})
