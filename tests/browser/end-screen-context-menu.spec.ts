import type { Locator, Page } from '@playwright/test'

import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

const triggerVideoEnd = async (page: Page) => {
  await page.evaluate(() => {
    const video = document.querySelector('video')!
    video.pause()
    Object.defineProperty(video, 'ended', { configurable: true, get: () => true })
    video.dispatchEvent(new Event('ended'))
  })
}

const rightClickTarget = async (page: Page, locator: Locator) => {
  await expect(locator).toBeVisible({ timeout: 15_000 })
  const box = (await locator.boundingBox())!
  const x = Math.round(box.x + box.width / 2)
  const y = Math.round(box.y + box.height / 2)
  await page.mouse.click(x, y, { button: 'right' })
}

const setupWatchWithEndSpy = async (page: Page, autoplay: boolean) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await page.addInitScript((autoplayEnabled) => {
    localStorage.setItem('yt-client:settings', JSON.stringify({ autoplay: autoplayEnabled }))
    addEventListener('contextmenu', (event) => {
      document.documentElement.dataset.lastContextDefaultPrevented = String(event.defaultPrevented)
      const target = event.target as Element | null
      document.documentElement.dataset.lastContextOnLink = String(Boolean(target?.closest('a[href]')))
    })
  }, autoplay)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/watch?v=dockvid0001')

  const player = page.locator('[data-player-root]')
  const video = player.locator('video')
  await expect(video).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).currentTime)).toBeGreaterThan(0)
  return player
}

test('right-clicking recommended video tiles on the end screen opens the native link context menu (APP-1252)', async ({ page }) => {
  const player = await setupWatchWithEndSpy(page, false)
  await triggerVideoEnd(page)

  // Right-clicking non-link area on the ended player still opens Player menu
  const playerBox = (await player.boundingBox())!
  await page.mouse.click(Math.round(playerBox.x + playerBox.width - 10), Math.round(playerBox.y + 10), { button: 'right' })

  await expect(page.locator('html')).toHaveAttribute('data-last-context-on-link', 'false')
  await expect(page.locator('html')).toHaveAttribute('data-last-context-default-prevented', 'true')
  await expect(page.getByRole('menu', { name: 'Player menu' })).toBeVisible()

  // Right-clicking a recommended video tile dismisses Player menu and allows the native link context menu
  const suggestionLink = player.locator('[data-end-screen="suggestions"] a[href]').first()
  await rightClickTarget(page, suggestionLink)

  await expect(page.locator('html')).toHaveAttribute('data-last-context-on-link', 'true')
  await expect(page.locator('html')).toHaveAttribute('data-last-context-default-prevented', 'false')
  await expect(page.getByRole('menu', { name: 'Player menu' })).toHaveCount(0)
})

test('right-clicking the Up next countdown recommendation card opens the native link context menu (APP-1252)', async ({ page }) => {
  const player = await setupWatchWithEndSpy(page, true)
  await triggerVideoEnd(page)

  const countdownLink = player.locator('[data-end-screen="countdown"] a[href]').first()
  await rightClickTarget(page, countdownLink)

  await expect(page.locator('html')).toHaveAttribute('data-last-context-on-link', 'true')
  await expect(page.locator('html')).toHaveAttribute('data-last-context-default-prevented', 'false')
  await expect(page.getByRole('menu', { name: 'Player menu' })).toHaveCount(0)
})
