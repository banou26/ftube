import type { Page } from '@playwright/test'

import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

const UPRIGHT = { width: 412, height: 780 }
const SIDEWAYS = { width: 915, height: 300 }

test.use({ viewport: UPRIGHT, isMobile: true, hasTouch: true })

const play = async (page: Page) => {
  await hideFknNotice(page)
  await installMockPlayback(page, { picture: '#335577' })
  // a real phone opens full screen while it tells of a turn, an imitated one never without a press
  await page.addInitScript(() => {
    const asked: string[] = []
    let full: Element | undefined
    const show = (element?: Element) => {
      asked.push(element ? 'open' : 'close')
      full = element
      document.dispatchEvent(new Event('fullscreenchange'))
      return Promise.resolve()
    }
    Object.assign(window, { asked })
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => full ?? null })
    Element.prototype.requestFullscreen = function () { return show(this) }
    Document.prototype.exitFullscreen = () => show()
  })
  await page.goto('/watch?v=dockvid0001')
  const video = page.locator('[data-player-root] video')
  await expect.poll(() => video.evaluate(({ currentTime, videoWidth }: HTMLVideoElement) => currentTime && videoWidth), { timeout: 30_000 }).toBeGreaterThan(0)
  return video
}

const asked = (page: Page) => page.evaluate(() => (window as unknown as { asked: string[] }).asked)

test('turning a phone opens full screen while a video plays, and turning it back closes it (APP-2478)', async ({ page }) => {
  await play(page)
  await page.setViewportSize(SIDEWAYS)
  await expect.poll(() => asked(page)).toEqual(['open'])
  await page.setViewportSize(UPRIGHT)
  await expect.poll(() => asked(page)).toEqual(['open', 'close'])
})

test('a phone that folds asks for full screen as it is turned while closed, and not as it is opened', async ({ page }) => {
  const open = { width: 840, height: 700 }
  await page.setViewportSize(open)
  await play(page)
  await page.setViewportSize(UPRIGHT)
  await page.setViewportSize(open)
  await page.setViewportSize(UPRIGHT)
  await expect.poll(() => page.evaluate(() => screen.orientation.type.startsWith('landscape'))).toBe(false)
  expect(await asked(page)).toEqual([])
  await page.setViewportSize(SIDEWAYS)
  await expect.poll(() => asked(page)).toEqual(['open'])
})

/** Turns the phone, and lets the page hear of it. */
const turn = async (page: Page, to: typeof UPRIGHT) => {
  await page.setViewportSize(to)
  await expect.poll(() => page.evaluate(() => screen.orientation.type.startsWith('landscape'))).toBe(to === SIDEWAYS)
}

test('turning a phone leaves an upright video on the whole screen, and an open window with its page (APP-2478)', async ({ page }) => {
  const video = await play(page)
  await page.getByRole('button', { name: 'Share', exact: true }).first().click()
  await expect(page.getByRole('dialog', { name: 'Share' })).toBeVisible()
  await turn(page, SIDEWAYS)
  await turn(page, UPRIGHT)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Share' })).toHaveCount(0)

  await video.evaluate(element => Object.defineProperties(element, { videoWidth: { value: 360 }, videoHeight: { value: 640 } }))
  await page.keyboard.press('f')
  await expect.poll(() => asked(page)).toEqual(['open'])
  await turn(page, SIDEWAYS)
  await turn(page, UPRIGHT)
  await page.keyboard.press('f')
  await expect.poll(() => asked(page)).toEqual(['open', 'close'])
})

test('a turned phone gives the video the height of the window where full screen stays closed, and a paused one opens none (APP-2478)', async ({ page }) => {
  const video = await play(page)
  await video.evaluate(element => (element as HTMLVideoElement).pause())
  await page.setViewportSize(SIDEWAYS)
  const player = page.locator('[data-player-root]')
  await expect.poll(async () => (await player.boundingBox())!.height).toBe(SIDEWAYS.height)
  expect((await player.boundingBox())!.y).toBe(0)
  const home = page.getByRole('link', { name: 'FTube home' })
  await expect(home).toBeHidden()
  expect(await asked(page)).toEqual([])
  await page.setViewportSize(UPRIGHT)
  await expect.poll(async () => (await player.boundingBox())!.height).toBeLessThan(UPRIGHT.height / 2)
  await expect(home).toBeVisible()
})

test('turning a phone leaves somebody who types a search with it (APP-2478)', async ({ page }) => {
  await play(page)
  await page.getByRole('button', { name: 'Search FTube' }).click()
  const search = page.locator('header [name="search_query"]')
  await expect(search).toBeFocused()
  await page.setViewportSize(SIDEWAYS)
  await page.keyboard.type('train')
  await expect(search).toHaveValue('train')
  expect(await asked(page)).toEqual([])
})
