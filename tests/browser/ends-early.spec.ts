import type { Page } from '@playwright/test'

import { STREAM_REFUSED, YOUTUBE_REFUSES } from '../../src/frame/protocol'
import { installEngineHook } from './mock-engine'
import { installMockPartyRooms, MOCK_PARTY_INVITE } from './mock-party-rooms'
import { failPlayback, installMockPlayback } from './mock-playback'
import { setupShortsRoutes } from './mock-shorts'
import { expect, exposeExtension, hideFknNotice, test } from './test'

const WORDS = /^Videos stop within a minute in this (?:app|browser)/

/** As in Mullvad Browser, or in the window that an iPhone's app opens. */
const withoutWorkers = (page: Page, iPhone = false) => page.addInitScript((iPhone) => {
  Reflect.deleteProperty(Navigator.prototype, 'serviceWorker')
  if (iPhone) Object.defineProperty(Navigator.prototype, 'standalone', { get: () => false })
}, iPhone)

/** As in Chrome where this site may keep nothing. */
const keepsNothing = (page: Page) => page.addInitScript(() => {
  if (window === top) Object.defineProperty(window, 'localStorage', { get: () => { throw new DOMException('Access is denied for this document.', 'SecurityError') } })
})

const open = async (page: Page, video: Parameters<typeof installMockPlayback>[1] = {}, path = '/watch?v=dockvid0001') => {
  await hideFknNotice(page)
  await installMockPlayback(page, video)
  await page.goto(path)
  await expect.poll(() => page.locator('[data-player-root] video').evaluate((video: HTMLVideoElement) => video.currentTime), { timeout: 60_000 }).toBeGreaterThan(0.2)
}
const notice = (page: Page) => page.locator('[data-player-root]').getByRole('status').filter({ hasText: WORDS })
const copied = (page: Page) => page.evaluate(() => (window as unknown as { __copied?: string }).__copied)
/** The clipboard of a page that has no permission for it. */
const catchCopies = (page: Page) => page.addInitScript(() => {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text: string) => { Object.assign(window, { __copied: text }) } } })
})

test('a browser without service workers says at once that a video stops, and gives the link to its moment', async ({ page }) => {
  await withoutWorkers(page)
  await catchCopies(page)
  await open(page, { startTime: 41 })
  await expect(notice(page)).toHaveText('Videos stop within a minute in this browserCopy link')
  await notice(page).getByRole('button', { name: 'Copy link' }).click()
  await expect(page.locator('.toast')).toContainText('Link copied to clipboard')
  expect(await copied(page)).toMatch(/^https:\/\/ftube\.fkn\.app\/watch\?v=dockvid0001&t=4\d$/)

  await notice(page).getByRole('button', { name: 'Close' }).click()
  await expect(notice(page)).toHaveCount(0)
  // for the next video too
  await page.getByRole('link', { name: /Second Preview Video/ }).first().click()
  await expect(page).toHaveURL(/prevvid0002/)
  await expect.poll(() => page.locator('[data-player-root] video').evaluate((video: HTMLVideoElement) => video.currentTime)).toBeGreaterThan(0.2)
  await expect(notice(page)).toHaveCount(0)
})

test('an iPhone\'s app is left for Safari, or by the link where it lets nothing out', async ({ page }) => {
  // headless Chromium takes no press any more once it was to open such a link
  await page.addInitScript(() => {
    addEventListener('click', event => { if ((event.target as Element).closest('[href^="x-safari-"]')) event.preventDefault() }, true)
  })
  await withoutWorkers(page, true)
  await catchCopies(page)
  await open(page)
  await expect(notice(page)).toHaveText('Videos stop within a minute in this appOpen in Safari')
  const safari = notice(page).getByRole('link', { name: 'Open in Safari' })
  await page.locator('[data-player-root] video').evaluate((video: HTMLVideoElement) => { video.currentTime = 70 })
  await safari.click()
  await expect(safari).toHaveAttribute('href', /^x-safari-https:\/\/ftube\.fkn\.app\/watch\?v=dockvid0001&t=7\d$/)
  await notice(page).getByRole('button', { name: 'Copy link' }).click()
  await expect.poll(() => copied(page)).toMatch(/^https:\/\/ftube\.fkn\.app\/watch\?v=dockvid0001&t=7\d$/)
  // it is known from then on
  await page.getByRole('link', { name: /Second Preview Video/ }).first().click()
  await expect(page).toHaveURL(/prevvid0002/)
  await expect(notice(page)).toHaveText('Videos stop within a minute in this appCopy link')
})

test('a browser that lets no site keep anything says so too, once FKN\'s page could not start', async ({ page }) => {
  await keepsNothing(page)
  const refused = Promise.withResolvers<void>()
  await page.exposeFunction('refused', () => refused.promise)
  await page.addInitScript(() => {
    ServiceWorkerContainer.prototype.register = async () => {
      await (window as unknown as { refused: () => Promise<void> }).refused()
      throw new DOMException('The user denied permission to use Service Worker.', 'NotSupportedError')
    }
  })
  await open(page)
  await expect(notice(page)).toHaveCount(0)
  refused.resolve()
  await expect(notice(page)).toHaveText('Videos stop within a minute in this browserCopy link', { timeout: 60_000 })
})

test('the link of a party has its invite', async ({ page }) => {
  await withoutWorkers(page)
  await catchCopies(page)
  await installMockPartyRooms(page)
  await open(page)
  await page.getByRole('button', { name: /Watch together/ }).click()
  await page.getByRole('button', { name: 'Start a room', exact: true }).click()
  await expect(page.getByRole('button', { name: /Hosting/ })).toBeVisible()
  await page.keyboard.press('Escape')
  await notice(page).getByRole('button', { name: 'Copy link' }).click()
  await expect.poll(() => copied(page)).toBe(`${new URL(page.url()).origin}/party?v=dockvid0001#${MOCK_PARTY_INVITE}`)
})

const REFUSED = `${STREAM_REFUSED} (SABR stream status 2 after 3 attempts)`

for (const [kind, path, root, setUp] of [
  ['video', '/watch?v=dockvid0001', '[data-player-root]', (page: Page) => installMockPlayback(page, { waitsForEngine: true })],
  ['Short', '/shorts/shortvid001', '[data-shorts-player-root]', setupShortsRoutes],
] as const) {
  test(`a ${kind} that stops there says so at once, with the way out in place of Retry`, async ({ page }) => {
    await withoutWorkers(page)
    await hideFknNotice(page)
    await setUp(page)
    await page.goto(path)
    const player = page.locator(root).first()
    const video = player.locator('video').first()
    await expect.poll(() => video.evaluate((video: HTMLVideoElement) => video.currentTime), { timeout: 60_000 }).toBeGreaterThan(0.2)
    await failPlayback(video, REFUSED)
    await expect(player.locator('.playback-status, .status')).toHaveText('Videos stop within a minute in this browserCopy link')
    await expect(player.getByRole('button', { name: 'Copy link' })).toBeVisible()
  })

  test(`a ${kind} that YouTube refuses before it plays says that there too`, async ({ page }) => {
    await withoutWorkers(page)
    await hideFknNotice(page)
    await setUp(page)
    await installEngineHook(page, ({ words }) => ({
      call: ({ method, args, next }) => {
        if (method !== 'openPlayback') return next(...args)
        throw new Error(words)
      },
    }), { words: REFUSED })
    await page.goto(path)
    const player = page.locator(root).first()
    await expect(player.locator('.playback-status, .status')).toContainText(`${YOUTUBE_REFUSES}. Trying again`, { timeout: 30_000 })
    await expect(player.getByRole('button', { name: 'Retry', exact: true })).toBeVisible()
  })
}

test('nobody else reads of it', async ({ page, context }) => {
  test.setTimeout(150_000)
  await test.step('a browser that has them', async () => {
    await open(page)
    await expect(notice(page)).toHaveCount(0)
  })
  await test.step('one that keeps nothing for this site alone', async () => {
    const other = await context.newPage()
    await keepsNothing(other)
    await open(other)
    await expect(notice(other)).toHaveCount(0)
    await other.close()
  })
  await test.step('one with FKN\'s extension', async () => {
    const other = await context.newPage()
    await withoutWorkers(other)
    await exposeExtension(other)
    await open(other)
    await expect(notice(other)).toHaveCount(0)
    await other.close()
  })
  await test.step('a live stream, which plays on', async () => {
    const other = await context.newPage()
    await withoutWorkers(other)
    await open(other, { isLive: true })
    await expect(notice(other)).toHaveCount(0)
    await other.close()
  })
  await test.step('an embed on another page', async () => {
    const other = await context.newPage()
    await withoutWorkers(other)
    await hideFknNotice(other)
    await installMockPlayback(other)
    await other.route('**/__host', route => route.fulfill({ contentType: 'text/html', body: '<iframe src="/embed/dockvid0001?autoplay=1" width="640" height="360"></iframe>' }))
    await other.goto('/__host')
    const embed = other.frameLocator('iframe')
    await expect(embed.locator('[data-player-root] video')).toBeVisible({ timeout: 60_000 })
    await expect(embed.locator('.poster')).toHaveCount(0)
    await expect(embed.getByText(WORDS)).toHaveCount(0)
    await other.close()
  })
})
