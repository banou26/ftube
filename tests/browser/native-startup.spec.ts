import type { Page } from '@playwright/test'

import { PLAYBACK_REFUSED } from '../../src/frame/protocol'
import { installKeptPlayback } from './kept-playback'
import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { setupShortsRoutes } from './mock-shorts'
import { expect, hideFknNotice, test } from './test'

const openWithFailures = async (page: Page, short: boolean, rejections: number) => {
  if (short) await setupShortsRoutes(page)
  else {
    await hideFknNotice(page)
    await installMockPlayback(page)
  }
  await page.unroute('**/src/player/shaka.ts*')
  await installKeptPlayback(page)
  const id = short ? 'shortvid001' : 'dockvid0001'
  await installEngineHook(page, id => ({
    call: ({ method, args, next }) => {
      if (method === 'openPlayback' && args[0] === id) {
        const data = document.documentElement.dataset
        data.opens = String(Number(data.opens ?? 0) + 1)
      }
      return next(...args)
    },
  }), id)
  await page.addInitScript(rejections => {
    if (window !== window.top) return
    HTMLMediaElement.prototype.play = new Proxy(Reflect.get(HTMLMediaElement.prototype, 'play'), {
      apply(play, element: HTMLMediaElement) {
        const data = document.documentElement.dataset
        if (Number(data.opens) <= rejections && element.closest('[data-player-root], [data-short-id="shortvid001"]')) {
          data.rejections = String(Number(data.rejections ?? 0) + 1)
          return Promise.reject(new DOMException('Source failed', 'NotSupportedError'))
        }
        return play.call(element)
      },
    })
  }, rejections)
  await page.goto(short ? '/shorts/shortvid001' : '/watch?v=dockvid0001')
}

for (const short of [false, true]) {
  test(`a rejected play on an allowed ${short ? 'Short' : 'video'} restarts the native player`, async ({ page }) => {
    await openWithFailures(page, short, 1)
    const root = page.locator('html')
    await expect(root).toHaveAttribute('data-rejections', '1', { timeout: 30_000 })
    await expect(root).toHaveAttribute('data-opens', '2', { timeout: 15_000 })
    const player = page.locator(short ? '[data-short-id="shortvid001"]' : '[data-player-root]')
    await expect.poll(() => player.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(0.5)
    await expect(player.locator('iframe, [data-playability-status]')).toHaveCount(0)
    await expect(root).toHaveAttribute('data-rejections', '1')
  })
}

test('a Short that exhausts its restarts offers Retry without a Play icon over it', async ({ page }) => {
  await openWithFailures(page, true, 3)
  const player = page.locator('[data-short-id="shortvid001"]')
  const retry = player.getByRole('button', { name: 'Retry', exact: true })
  await expect(retry).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('html')).toHaveAttribute('data-rejections', '3')
  await expect(player.locator('.paused-glyph')).toHaveCount(0)
  await page.keyboard.press('k')
  await expect(page.locator('html')).toHaveAttribute('data-rejections', '3')
  await retry.click()
  await expect.poll(() => player.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 15_000 }).toBeGreaterThan(0.5)
  await expect(page.locator('html')).toHaveAttribute('data-opens', '4')
  await expect(retry).toHaveCount(0)
})

test('a second startup error cannot reopen a Short waiting on a sign-in decision', async ({ page }) => {
  await setupShortsRoutes(page)
  await page.clock.install()
  await page.goto('/shorts/shortvid001')
  const player = page.locator('[data-short-id="shortvid001"]')
  const video = player.locator('video')
  await expect(video).toHaveJSProperty('paused', false, { timeout: 30_000 })
  await video.evaluate((element, refusal) => {
    element.dispatchEvent(new CustomEvent('mock-failure', { detail: refusal }))
    element.dispatchEvent(new CustomEvent('mock-failure', { detail: 'Load interrupted' }))
  }, PLAYBACK_REFUSED + JSON.stringify({ status: 'LOGIN_REQUIRED', title: 'Sign in to watch', signIn: true, manualRetry: true, final: false }))
  const retry = player.getByRole('button', { name: 'Retry', exact: true })
  await expect(retry).toBeVisible()
  await page.clock.runFor(3_000)
  await expect(retry).toBeVisible()
  await retry.click()
  await expect(retry).toHaveCount(0)
  await expect(video).toHaveJSProperty('paused', false)
})

test('a late autoplay denial cannot mute or pause the Short that was activated again', async ({ page }) => {
  await setupShortsRoutes(page)
  await page.unroute('**/src/player/shaka.ts*')
  await installKeptPlayback(page)
  await page.goto('/shorts?play=1')
  const first = page.locator('[data-short-id="shortvid001"] video')
  const second = page.locator('[data-short-id="shortvid002"] video')
  await expect(first).toHaveJSProperty('paused', false, { timeout: 30_000 })
  await expect.poll(() => second.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThanOrEqual(2)
  await second.evaluate((v: HTMLVideoElement) => {
    const play = v.play.bind(v)
    v.play = async () => {
      v.play = play
      v.dataset.pending = 'true'
      await new Promise<void>(resolve => v.addEventListener('finish-play', () => resolve(), { once: true }))
      v.dataset.pending = 'false'
      throw new DOMException('Earlier request', 'NotAllowedError')
    }
  })
  await page.keyboard.press('ArrowDown')
  await expect(second).toHaveAttribute('data-pending', 'true')
  await page.keyboard.press('ArrowUp')
  await expect(first).toHaveJSProperty('paused', false)
  await expect(second).toHaveJSProperty('paused', true)
  await page.keyboard.press('ArrowDown')
  await expect(second).toHaveJSProperty('paused', false)
  await expect(second).toHaveJSProperty('muted', false)
  await second.dispatchEvent('finish-play')
  await expect(second).toHaveAttribute('data-pending', 'false')
  await expect(second).toHaveJSProperty('paused', false)
  await expect.poll(() => second.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(0.3)
  await expect(second).toHaveJSProperty('muted', false)
})
