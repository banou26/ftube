import type { Page } from '@playwright/test'
import type { SegmentRequest } from '../../src/frame/protocol'

import { PLAYBACK_REFUSED } from '../../src/frame/protocol'
import { installGeneratedStream } from './generated-stream'
import { installKeptPlayback } from './kept-playback'
import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { setupShortsRoutes } from './mock-shorts'
import { expect, hideFknNotice, test } from './test'

const seekDuringStartup = async (page: Page, live: boolean) => {
  await hideFknNotice(page)
  await installGeneratedStream(page, live ? { windowSeconds: 180 } : { duration: 180 })
  const videoId = 'xVa3FD9c938'
  await installEngineHook(page, videoId => {
    const release = new Promise<void>(resolve => window.addEventListener('release-playback', () => resolve(), { once: true }))
    return {
      call: async ({ method, args, next }) => {
        if (method === 'watch') return { ...await next(...args) as object, commentsHidden: false, commentCountText: '1' }
        if (method === 'comments') {
          const runs = [{ text: '0:25', videoId, startSeconds: 25 }, { text: ' and ' }, { text: '1:04', videoId, startSeconds: 64 }]
          return { items: [{ id: 'times', text: '0:25 and 1:04', runs, replyCount: 0 }], countText: '1 Comment' }
        }
        if (method === 'openPlayback') {
          document.documentElement.dataset.playbackHeld = 'true'
          await release
        }
        return next(...args)
      },
    }
  }, videoId)
  const path = `/watch?v=${videoId}`
  await page.goto(path)
  await expect(page.locator('html')).toHaveAttribute('data-playback-held', 'true', { timeout: 30_000 })
  const comment = page.locator('.comments-slot .comment-text')
  await comment.getByRole('link', { name: '0:25', exact: true }).click({ timeout: 15_000 })
  await comment.getByRole('link', { name: '1:04', exact: true }).click({ timeout: 15_000 })
  const time = () => page.locator('main [data-player-root] video').evaluate((video: HTMLVideoElement) => video.currentTime)
  expect(await time()).toBe(0)
  await page.evaluate(() => window.dispatchEvent(new Event('release-playback')))
  // The live stream first buffers near 3:00. Require playback advancing at the requested time.
  await expect(async () => {
    const position = await time()
    expect(position).toBeGreaterThan(65)
    expect(position).toBeLessThan(70)
  }).toPass({ timeout: 20_000 })
  await expect(page).toHaveURL(path)
}

test('the last comment timestamp clicked during startup seeks in place once playback opens', ({ page }) => seekDuringStartup(page, false))
test('a comment timestamp clicked during startup stays behind the live edge', ({ page }) => seekDuringStartup(page, true))

const openWithFailures = async (page: Page, short: boolean, rejections: number, blockAutoplay = false) => {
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
  await page.addInitScript(({ rejections, blockAutoplay }) => {
    if (window !== window.top) return
    HTMLMediaElement.prototype.play = new Proxy(Reflect.get(HTMLMediaElement.prototype, 'play'), {
      apply(play, element: HTMLMediaElement) {
        const data = document.documentElement.dataset
        if (Number(data.opens) <= rejections && element.closest('[data-player-root], [data-short-id="shortvid001"]')) {
          if (blockAutoplay && Number(data.denied ?? 0) < 2) {
            data.denied = String(Number(data.denied ?? 0) + 1)
            return Promise.reject(new DOMException('Autoplay blocked', 'NotAllowedError'))
          }
          data.rejections = String(Number(data.rejections ?? 0) + 1)
          return Promise.reject(new DOMException('Source failed', 'NotSupportedError'))
        }
        return play.call(element)
      },
    })
  }, { rejections, blockAutoplay })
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

for (const control of ['video overlay', 'video bar', 'keyboard', 'Short']) {
  test(`a manual Play error after blocked autoplay restarts playback from the ${control}`, async ({ page }) => {
    const short = control === 'Short'
    await openWithFailures(page, short, 1, true)
    const root = page.locator('html')
    const player = page.locator(short ? '[data-short-id="shortvid001"]' : '[data-player-root]')
    await expect(root).toHaveAttribute('data-denied', '2', { timeout: 30_000 })
    await expect(player.locator(short ? '.paused-glyph' : '.first-play')).toBeVisible()
    if (control === 'keyboard') await page.keyboard.press('k')
    else if (short) await player.getByRole('button', { name: 'Play', exact: true }).click()
    else await player.locator(control === 'video overlay' ? '.first-play' : '[data-control-id="play"]').click()
    await expect(root).toHaveAttribute('data-rejections', '1')
    await expect(root).toHaveAttribute('data-opens', '2', { timeout: 10_000 })
    await expect.poll(() => player.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(0.5)
  })
}

test('swiping past a Short whose media stopped keeps the next Short playable', async ({ page }) => {
  await setupShortsRoutes(page)
  await page.unroute('**/src/player/shaka.ts*')
  await installKeptPlayback(page)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.name))
  const refusal = PLAYBACK_REFUSED + JSON.stringify({ status: 'LOGIN_REQUIRED', title: 'Sign in to watch', signIn: true, manualRetry: true, final: false })
  await installEngineHook(page, message => {
    const playing = new Promise<void>(resolve => window.addEventListener('stop-first-stream', () => resolve(), { once: true }))
    return {
      call: async ({ method, args, next }) => {
        if (method === 'openPlayback') return { ...await next(...args) as object, id: args[0] }
        if (method === 'requestSegment') {
          const request = args[0] as SegmentRequest
          if (request.sessionId === 'shortvid001' && request.track === 'video' && request.startTimeMs >= 4_000) {
            await playing
            throw new Error(message)
          }
        }
        return next(...args)
      },
    }
  }, refusal)
  await page.goto('/shorts/shortvid001')
  const first = page.locator('[data-short-id="shortvid001"]')
  await expect.poll(() => first.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 30_000 }).toBeGreaterThan(0.3)
  await page.evaluate(() => window.dispatchEvent(new Event('stop-first-stream')))
  await expect(first.getByRole('button', { name: 'Retry' })).toBeVisible({ timeout: 30_000 })
  await page.keyboard.press('ArrowDown')
  const next = page.locator('[data-short-id="shortvid002"] video')
  await expect.poll(() => next.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 15_000 }).toBeGreaterThan(0.5)
  expect(errors).toEqual([])
})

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
