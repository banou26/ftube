import type { Page } from '@playwright/test'
import type { SegmentRequest } from '../../src/frame/protocol'

import { PLAYBACK_REFUSED, STREAM_REFUSED } from '../../src/frame/protocol'
import { installGeneratedStream } from './generated-stream'
import { installKeptPlayback } from './kept-playback'
import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { setupShortsRoutes } from './mock-shorts'
import { expect, hideFknNotice, test } from './test'

const openWithTimestamps = async (page: Page, { live, holdFromMs, failure, startAt }: {
  live?: boolean, holdFromMs?: number, failure?: string, startAt?: number
} = {}) => {
  await hideFknNotice(page)
  await installGeneratedStream(page, live ? { windowSeconds: 180 } : { duration: 180 })
  const videoId = 'xVa3FD9c938'
  await installEngineHook(page, ({ videoId, holdFromMs, failure }) => {
    const wait = (event: string) => new Promise<void>(resolve => window.addEventListener(event, () => resolve(), { once: true }))
    const release = wait('release-playback')
    const media = wait('release-media')
    return {
      call: async ({ method, args, next }) => {
        if (method === 'watch') return { ...await next(...args) as object, commentsHidden: false, commentCountText: '1' }
        if (method === 'comments') {
          const runs = [
            { text: '0:00', videoId, startSeconds: 0 }, { text: ' ' },
            { text: '0:25', videoId, startSeconds: 25 }, { text: ' ' },
            { text: '1:04', videoId, startSeconds: 64 },
          ]
          return { items: [{ id: 'times', text: '0:00 0:25 1:04', runs, replyCount: 0 }], countText: '1 Comment' }
        }
        const data = document.documentElement.dataset
        if (method === 'openPlayback') {
          data.opens = String(Number(data.opens ?? 0) + 1)
          await release
        }
        if (method === 'requestSegment' && data.opens === '1' && holdFromMs !== undefined) {
          const { kind, startTimeMs } = args[0] as SegmentRequest
          if (kind === 'media' && startTimeMs >= holdFromMs) {
            await media
            if (failure) throw new Error(failure)
          }
        }
        return next(...args)
      },
    }
  }, { videoId, holdFromMs, failure })
  const path = `/watch?v=${videoId}` + (startAt === undefined ? '' : `&t=${startAt}`)
  await page.goto(path)
  await expect(page.locator('html')).toHaveAttribute('data-opens', '1', { timeout: 30_000 })
  const comment = page.locator('.comments-slot .comment-text')
  await expect(comment).toBeVisible({ timeout: 15_000 })
  const video = page.locator('main [data-player-root] video')
  const time = () => video.evaluate((v: HTMLVideoElement) => v.currentTime)
  return {
    path, video, time,
    click: (name: string) => comment.getByRole('link', { name, exact: true }).click({ timeout: 15_000 }),
    release: () => page.evaluate(() => window.dispatchEvent(new Event('release-playback'))),
    expectPlayingFrom: (at: number) => expect(async () => {
      const position = await time()
      expect(position).toBeGreaterThan(at + 1)
      expect(position).toBeLessThan(at + 6)
    }).toPass({ timeout: 20_000 }),
  }
}

const seekDuringStartup = async (page: Page, live: boolean) => {
  const { click, time, release, path, expectPlayingFrom } = await openWithTimestamps(page, { live })
  await click('0:25')
  await click('1:04')
  expect(await time()).toBe(0)
  await release()
  // The live stream first buffers near 3:00. Require playback advancing at the requested time.
  await expectPlayingFrom(64)
  await expect(page).toHaveURL(path)
}

test('the last comment timestamp clicked during startup seeks in place once playback opens', ({ page }) => seekDuringStartup(page, false))
test('a comment timestamp clicked during startup stays behind the live edge', ({ page }) => seekDuringStartup(page, true))

for (const live of [false, true]) {
  test(`a comment timestamp clicked after a ${live ? 'live' : 'video'} refusal belongs to the retry`, async ({ page }) => {
    // Let the first five-second segment play before refusing the next one.
    const start = live ? 180 : 0
    const { click, time, release, expectPlayingFrom } = await openWithTimestamps(page, {
      live, holdFromMs: (start + 5) * 1_000, failure: STREAM_REFUSED,
    })
    await release()
    await expect.poll(time, { timeout: 15_000 }).toBeGreaterThan(start + 0.5)
    await page.evaluate(() => window.dispatchEvent(new Event('release-media')))
    await expect(page.locator('.playback-status')).toContainText('Trying again')
    await click('1:04')
    await page.getByRole('button', { name: 'Retry', exact: true }).click()
    await expect(page.locator('html')).toHaveAttribute('data-opens', '2')
    await expectPlayingFrom(64)
  })
}

const seekDuringCheck = async (page: Page, live: boolean) => {
  const { click, video, release, expectPlayingFrom } = await openWithTimestamps(page,
    live ? { live, holdFromMs: 185_000, failure: 'youtube: unknown playback session ended' } : {},
  )
  await release()
  await expectPlayingFrom(live ? 180 : 0)
  if (!live) {
    await page.keyboard.press('k')
    await video.evaluate((v: HTMLVideoElement) => {
      v.play = async () => { throw new DOMException('Source failed', 'NotSupportedError') }
    })
  }
  const check = Promise.withResolvers<void>()
  await page.route(url => url.pathname === '/', async route => {
    if (route.request().method() !== 'HEAD') return route.fallback()
    await check.promise
    await route.fulfill({ status: 204 })
  })
  try {
    await Promise.all([
      page.waitForRequest(r => r.method() === 'HEAD' && new URL(r.url()).pathname === '/', { timeout: 12_000 }),
      live ? page.evaluate(() => window.dispatchEvent(new Event('release-media'))) : click('0:25'),
    ])
    if (live) await expect(video).toHaveJSProperty('readyState', 0)
    await click('1:04')
  } finally {
    check.resolve()
  }
  await expect(page.locator('html')).toHaveAttribute('data-opens', '2')
  await expectPlayingFrom(64)
}

test('a comment timestamp clicked during a failed video connection check belongs to the retry', ({ page }) => seekDuringCheck(page, false))
test('a comment timestamp clicked during a closed live session check belongs to the retry', ({ page }) => seekDuringCheck(page, true))

test('a pause while the first frame loads takes precedence over an earlier comment timestamp', async ({ page }) => {
  const { click, video, time, release, expectPlayingFrom } = await openWithTimestamps(page, { holdFromMs: 0 })
  await click('1:04')
  await release()
  await expect(video).toHaveJSProperty('paused', false)
  await page.keyboard.press('k')
  await page.evaluate(() => window.dispatchEvent(new Event('release-media')))
  await expect.poll(time).toBeGreaterThanOrEqual(64)
  await expect(video).toHaveJSProperty('seeking', false)
  await expect(video).toHaveJSProperty('paused', true)
  expect(await time()).toBe(64)
  await click('0:25')
  await expectPlayingFrom(25)
})

test('a queued timestamp respects blocked autoplay and a fresh click on 0:00 survives a play error', async ({ page }) => {
  const { click, video, time, release, expectPlayingFrom } = await openWithTimestamps(page, { startAt: 95 })
  await video.evaluate((v: HTMLVideoElement) => {
    const play = v.play.bind(v)
    v.play = async () => {
      const count = Number(v.dataset.plays ?? 0) + 1
      v.dataset.plays = String(count)
      if (count <= 2) throw new DOMException('Autoplay blocked', 'NotAllowedError')
      if (count === 3) throw new DOMException('Source failed', 'NotSupportedError')
      return play()
    }
  })
  await click('1:04')
  await release()
  await expect.poll(time).toBe(64)
  await expect(video).toHaveJSProperty('paused', true)
  await expect(video).toHaveAttribute('data-plays', '2')
  await click('0:00')
  await expect(page.locator('html')).toHaveAttribute('data-opens', '2')
  await expectPlayingFrom(0)
})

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
