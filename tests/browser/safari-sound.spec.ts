import type { Locator, Page } from '@playwright/test'
import type { SourceWatchMeta } from '../../src/sources/types'

import { installKeptPlayback } from './kept-playback'
import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { setupShortsRoutes } from './mock-shorts'
import { expect, hideFknNotice, test } from './test'

// Safari remembers the press per element. Only count the first gesture, even though Playwright
// treats later page.evaluate() calls as fresh ones.
const firstPress = (page: Page, mutedAtStart = true) => page.addInitScript((mutedAtStart) => {
  if (self !== top) return
  localStorage.setItem('yt-client:settings', JSON.stringify({ muted: mutedAtStart, volume: 0.6 }))
  Object.defineProperty(navigator, 'vendor', { value: 'Apple Computer, Inc.' })
  let during = false
  Object.defineProperty(navigator, 'userActivation', { value: { get isActive () { return during } } })
  window.addEventListener('pointerup', () => {
    during = true
    setTimeout(() => { during = false })
  }, { capture: true, once: true })
  const ready = new WeakSet<HTMLMediaElement>()
  const muted = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'muted')!
  Object.defineProperty(HTMLMediaElement.prototype, 'muted', {
    ...muted,
    set (this: HTMLMediaElement, value: boolean) {
      if (during) ready.add(this)
      muted.set!.call(this, value)
    },
  })
  Object.assign(window, { readyForSound: (video: HTMLVideoElement) => ready.has(video) })
}, mutedAtStart)

const ready = (video: Locator) => video.evaluate((v: HTMLVideoElement) =>
  (window as unknown as { readyForSound: (el: HTMLVideoElement) => boolean }).readyForSound(v))

const plays = (video: Locator, muted: boolean) => expect.poll(() =>
  video.evaluate((v: HTMLVideoElement) => ({
    playing: v.readyState >= 2 && !v.paused && v.currentTime > 0 && v.currentTime < 12,
    muted: v.muted,
  })), { timeout: 30_000 }).toEqual({ playing: true, muted })

for (const sound of [true, false]) {
  test(`a playlist keeps ${sound ? 'sound from one press' : 'an intentional mute'} across two automatic changes`, async ({ page }) => {
    await hideFknNotice(page)
    await firstPress(page)
    await installMockPlayback(page, { ends: true })
    if (sound) {
      await page.unroute('**/src/player/shaka.ts*')
      await installKeptPlayback(page)
    }
    await installEngineHook(page, () => ({
      call: async ({ method, args, next }) => {
        const answer = await next(...args)
        if (method !== 'watch' || args[1] !== 'PLqueue') return answer
        const items = ['dockvid0001', 'prevvid0002', 'prevvid0003'].map((id, i) => ({ id, title: `Entry ${i + 1}`, badges: [] }))
        return { ...answer as SourceWatchMeta, playlist: { id: 'PLqueue', title: 'Queue', currentIndex: args[2] as number, items } }
      },
    }))
    await page.goto('/watch?v=dockvid0001&list=PLqueue&index=1')
    const root = page.locator('[data-player-root]')
    const video = root.locator('video')
    await plays(video, true)
    if (sound) {
      await video.hover()
      await root.getByRole('button', { name: 'Unmute', exact: true }).click()
      await plays(video, false)
    }
    const first = await video.elementHandle()
    for (const id of ['prevvid0002', 'prevvid0003']) {
      await video.evaluate((v: HTMLVideoElement) => { v.currentTime = v.duration - 1.5 })
      await page.waitForURL(url => url.searchParams.get('v') === id)
      await plays(video, !sound)
      expect(await ready(video), `sound on ${id}`).toBe(sound)
      expect(await video.evaluate((el, first) => el === first, first)).toBe(id === 'prevvid0003')
    }
  })
}

test('the same tap reaches a preloaded Short, including a paused one', async ({ page }) => {
  await firstPress(page, false)
  await setupShortsRoutes(page, { blockFirstSound: true })
  await page.goto('/shorts/shortvid001')
  const first = page.locator('[data-short-id="shortvid001"]')
  const second = page.locator('[data-short-id="shortvid002"] video')
  await plays(first.locator('video'), true)
  await expect.poll(() => second.evaluate((v: HTMLVideoElement) => v.readyState >= 2 && v.paused && !v.muted)).toBe(true)
  expect(await ready(second)).toBe(false)
  await first.getByRole('button', { name: 'Tap for sound', exact: true }).click()
  await plays(first.locator('video'), false)
  expect(await ready(second)).toBe(true)
  await page.keyboard.press('ArrowDown')
  await plays(second, false)
})
