import type { Locator, Page } from '@playwright/test'

import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, startCaptionsOff, test } from './test'

const bounds = (locator: Locator) => locator.evaluate(el => {
  const { left, top, right, bottom, width, height } = el.getBoundingClientRect()
  return { left, top, right, bottom, width, height }
})

const openWatch = async (page: Page) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await hideFknNotice(page)
  await startCaptionsOff(page)
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await installMockPlayback(page)
  await installEngineHook(page, () => ({
    call: async ({ method, args, next }) => {
      if (method === 'watch') {
        const meta = await next(...args) as { related: object[] }
        return {
          ...meta, commentsHidden: false, commentCountText: '30 comments',
          related: Array.from({ length: 18 }, (_, index) => ({
            ...meta.related[0], id: `suggested-${index}`, title: `Suggestion ${index}`,
          })),
        }
      }
      if (method === 'comments') {
        return {
          items: Array.from({ length: 30 }, (_, index) => {
            const text = `Discussion entry ${index}`
            return { id: `comment-${index}`, text, runs: [{ text }], author: { id: 'UCviewer', name: 'Viewer' } }
          }),
        }
      }
      return next(...args)
    },
  }))
  await page.goto('/watch?v=dockvid0001')
  const stage = page.locator('[data-watch-player-stage]')
  const player = stage.locator('[data-player-root]')
  const video = player.locator('video')
  await expect(video).toHaveJSProperty('duration', 180)
  await expect(page.getByText('Discussion entry 0', { exact: true })).toBeVisible()
  await expect(page.locator('aside.secondary article')).toHaveCount(18)
  return { stage, player, video }
}

test('Sticky on scroll keeps the same Watch video, wide seek bar, focus and usable suggestions', async ({ page }) => {
  const { stage, player, video } = await openWatch(page)
  await page.evaluate(async path => {
    const { updateSettings } = await import(path) as typeof import('../../src/settings')
    updateSettings({ ambientMode: true, ambientArea: 'full-page' })
  }, '/src/settings.ts')
  await expect(page.locator('main')).toHaveAttribute('data-ambient-full-page', 'true')
  const original = (await video.elementHandle())!
  const first = await bounds(player)
  const comments = page.locator('.comments-slot')
  const commentTop = (await bounds(comments)).top
  await page.evaluate(() => scrollTo(0, 900))
  await expect(player).not.toBeInViewport()
  await page.evaluate(() => scrollTo(0, 0))
  await expect(player).toBeInViewport()

  await player.hover()
  await player.getByRole('button', { name: 'Settings', exact: true }).click()
  await player.getByRole('menuitem', { name: 'More options', exact: true }).click()
  const toggle = player.getByRole('menuitemcheckbox', { name: /Sticky on scroll/ })
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('Escape')
  await page.keyboard.press('c')
  await expect(video).toHaveAttribute('data-caption-track', 'en-cap')
  const seek = player.getByRole('slider', { name: 'Seek', exact: true })
  await seek.focus()
  const before = await video.evaluate(el => (el as HTMLVideoElement).currentTime)
  await page.evaluate(() => scrollTo(0, 160))
  await expect(stage).toHaveAttribute('data-sticky-player', '')
  const shrinking = await bounds(player)
  expect(shrinking.height).toBeLessThan(first.height)
  expect(shrinking.bottom).toBeCloseTo(first.bottom - 160, 0)
  await page.evaluate(() => scrollTo(0, 900))
  await expect.poll(async () => (await bounds(player)).height).toBeLessThanOrEqual(288)
  const strip = await bounds(player)
  await expect(page.locator('main')).not.toHaveAttribute('data-ambient-full-page', 'true')
  await expect(stage.locator('[data-ambient-glow]')).toHaveAttribute('data-ambient-scroll-suppressed', 'true')
  expect(strip.top).toBe((await bounds(page.locator('header'))).bottom)
  expect(strip.left).toBe(first.left)
  expect(strip.width).toBe(first.width)
  expect(strip.right).toBeLessThan((await bounds(page.locator('.secondary'))).left)
  expect((await bounds(seek)).width).toBeGreaterThan(strip.width * 0.9)
  expect(await comments.evaluate(el => el.getBoundingClientRect().top + scrollY)).toBeCloseTo(commentTop, 0)
  expect(await page.locator('aside.secondary').evaluate(el => {
    const { left, width } = el.getBoundingClientRect()
    return el.contains(document.elementFromPoint(left + width / 2, 180))
  })).toBe(true)
  await expect(seek).toBeFocused()
  await expect(video).toHaveAttribute('data-caption-track', 'en-cap')
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).currentTime)).toBeGreaterThan(before)
  await expect(page.locator('[data-player-root] video')).toHaveCount(1)
  await expect(page.locator('aside[aria-label="Miniplayer"]')).toHaveAttribute('aria-hidden', 'true')

  await video.evaluate(el => (el as HTMLVideoElement).pause())
  const stopped = await video.evaluate(el => (el as HTMLVideoElement).currentTime)
  await page.evaluate(() => scrollTo(0, 0))
  await expect(stage).not.toHaveAttribute('data-sticky-player')
  await expect(page.locator('main')).toHaveAttribute('data-ambient-full-page', 'true')
  expect(await bounds(player)).toEqual(first)
  await expect(video).toHaveJSProperty('paused', true)
  await expect(video).toHaveJSProperty('currentTime', stopped)
  expect(await original.evaluate(el => el === document.querySelector('[data-watch-player-stage] video'))).toBe(true)
  await original.dispose()
})

test('theater follows the discussion column and yields to fullscreen, picture in picture and phone layouts', async ({ page }) => {
  const { stage, player, video } = await openWatch(page)
  await page.evaluate(async path => {
    const { updateSettings } = await import(path) as typeof import('../../src/settings')
    updateSettings({ stickyOnScroll: true, theater: 'theater' })
  }, '/src/settings.ts')
  await expect(page.locator('main')).toHaveClass(/theater/)
  await page.evaluate(() => scrollTo(0, 1000))
  await expect(stage).toHaveAttribute('data-sticky-player', '')
  const column = await bounds(page.locator('.primary'))
  expect(await bounds(player)).toMatchObject({ left: column.left, width: column.width })
  await page.evaluate(() => document.documentElement.style.setProperty('--fkn-inset-top', '40px'))
  await expect.poll(async () => (await bounds(player)).top).toBe(96)

  await video.evaluate(el => {
    const media = el as HTMLVideoElement
    media.pause()
    media.currentTime = 55
    Object.defineProperty(document, 'pictureInPictureElement', { configurable: true, value: media })
    media.dispatchEvent(new Event('enterpictureinpicture'))
  })
  await expect(stage).not.toHaveAttribute('data-sticky-player')
  await video.evaluate(el => {
    Object.defineProperty(document, 'pictureInPictureElement', { configurable: true, value: null })
    el.dispatchEvent(new Event('leavepictureinpicture'))
  })
  await expect(stage).toHaveAttribute('data-sticky-player', '')

  await player.evaluate(el => {
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: el })
    document.dispatchEvent(new Event('fullscreenchange'))
  })
  await expect(stage).not.toHaveAttribute('data-sticky-player')
  await page.evaluate(() => {
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null })
    document.dispatchEvent(new Event('fullscreenchange'))
  })
  await expect(stage).toHaveAttribute('data-sticky-player', '')
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(stage).not.toHaveAttribute('data-sticky-player')
  await expect(video).toHaveJSProperty('currentTime', 55)
  await expect(video).toHaveJSProperty('paused', true)
  await expect(page.locator('[data-player-root] video')).toHaveCount(1)
})
