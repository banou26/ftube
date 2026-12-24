import type { Page } from '@playwright/test'
import type { EndScreenElement } from '../../src/frame/end-screen'

import { installMockPlayback } from './mock-playback'
import { expect, plainTest, test } from './test'

/* A made-up video of 180 s with a 2:1 picture and the elements of `g6Die8gVFn0` over its last minute: a channel and two
   videos, placed as on youtube.com 2026-11-10. In youtube.com's miniplayer the elements show without Hide, under the
   hover wash, where a click plays or pauses the video. */

const START = 120
const time = { startMs: START * 1000, endMs: 180_000 }
const tile = { ...time, left: 0.022807017, width: 0.32280701, aspectRatio: 1.7777778 }
const ELEMENTS: EndScreenElement[] = [
  { ...time, kind: 'channel', left: 0.82280701, top: 0.08421053, width: 0.15438597, aspectRatio: 1, title: 'Channel One', channelId: 'UCdockvid0001' },
  { ...tile, kind: 'video', top: 0.52807015, title: 'Third Preview Video', videoId: 'prevvid0003', badge: '3:00' },
  { ...tile, kind: 'video', top: 0.08421053, title: 'Second Preview Video', videoId: 'prevvid0002', badge: '3:00' },
]

const showAnnotations = (page: Page) => page.addInitScript(() => {
  if (window !== top || localStorage.getItem('yt-client:settings')) return
  localStorage.setItem('yt-client:settings', JSON.stringify({ annotations: true }))
})

const startPlayback = async (page: Page, timeout = 30_000) => {
  const video = page.locator('video')
  await expect(video).toBeVisible({ timeout })
  await expect.poll(
    () => video.evaluate(element => (element as HTMLVideoElement).currentTime),
    { timeout, message: 'playback did not start' },
  ).toBeGreaterThan(1)
  return video
}

const openVideo = async (page: Page) => {
  await showAnnotations(page)
  await page.addInitScript(() => {
    Object.defineProperty(HTMLVideoElement.prototype, 'videoWidth', { get: () => 1280 })
    Object.defineProperty(HTMLVideoElement.prototype, 'videoHeight', { get: () => 640 })
  })
  await installMockPlayback(page, { endScreen: ELEMENTS })
  await page.goto('/watch?v=dockvid0001')
  return startPlayback(page)
}

const paused = (page: Page) => page.locator('video').evaluate(element => (element as HTMLVideoElement).paused)

// the tile nearer the top, clear of the control bar, at the whole pixel nearest its center
const upperTileCenter = async (page: Page) => {
  const videos = page.getByRole('link', { name: /, video$/ })
  const tiles = await Promise.all([0, 1].map(async index => ({ index, box: (await videos.nth(index).boundingBox())! })))
  const { index, box } = tiles.sort((a, b) => a.box.y - b.box.y)[0]!
  return { tile: videos.nth(index), x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) }
}

// each element's box against the picture the video draws (object-fit: contain), as fractions of the picture
const layout = (page: Page) => page.evaluate(() => {
  const video = document.querySelector('video')!
  const box = video.getBoundingClientRect()
  const scale = Math.min(box.width / video.videoWidth, box.height / video.videoHeight)
  const picture = {
    left: box.left + (box.width - video.videoWidth * scale) / 2,
    top: box.top + (box.height - video.videoHeight * scale) / 2,
    width: video.videoWidth * scale,
    height: video.videoHeight * scale,
  }
  const elements = [...document.querySelectorAll<HTMLElement>('[data-end-screen="elements"] .element')]
    .filter(element => getComputedStyle(element).visibility === 'visible')
    .map((element) => {
      const rect = element.getBoundingClientRect()
      return {
        label: element.querySelector('[aria-label]')?.getAttribute('aria-label') ?? element.getAttribute('aria-label')!,
        left: (rect.left - picture.left) / picture.width,
        top: (rect.top - picture.top) / picture.height,
        width: rect.width / picture.width,
        height: rect.height,
        right: (rect.right - picture.left) / picture.width,
        bottom: (rect.bottom - picture.top) / picture.height,
        whole: [rect.left - box.left, rect.top - box.top, rect.width, rect.height].every(value => Number.isInteger(value)),
      }
    })
  return { picture, elements }
})

test('shows the creator\'s elements over the last seconds, scaled to the picture, and opens a video', async ({ page }) => {
  test.setTimeout(120_000)
  const video = await openVideo(page)
  await video.evaluate((element, seconds) => {
    (element as HTMLVideoElement).currentTime = seconds
  }, START - 2)

  const videos = page.getByRole('link', { name: /, video$/ })
  const channel = page.getByRole('link', { name: /, channel$/ })
  await expect(videos.first()).toBeHidden()
  await expect(videos.first()).toBeVisible({ timeout: 10_000 })
  await expect(videos).toHaveCount(2)
  await expect(videos.nth(1)).toBeVisible()
  await expect(channel).toBeVisible()
  expect(await video.evaluate(element => (element as HTMLVideoElement).currentTime)).toBeGreaterThanOrEqual(START)

  const shown = await layout(page)
  expect(shown.elements).toHaveLength(3)
  for (const element of shown.elements) {
    expect(element.whole, `${element.label} sits at whole pixels`).toBe(true)
    expect(element.left).toBeGreaterThanOrEqual(-0.01)
    expect(element.right).toBeLessThanOrEqual(1.01)
    expect(element.top).toBeGreaterThanOrEqual(-0.01)
    expect(element.bottom).toBeLessThanOrEqual(1.01)
  }

  // theater widens the picture, and once it settles each element keeps its place and size in it to the pixel
  await page.keyboard.press('t')
  await expect(async () => {
    const wide = await layout(page)
    expect(wide.picture.width).toBeGreaterThan(shown.picture.width + 100)
    for (const element of shown.elements) {
      const same = wide.elements.find(candidate => candidate.label === element.label)!
      expect(Math.abs(same.left - element.left) * wide.picture.width, element.label).toBeLessThanOrEqual(2)
      expect(Math.abs(same.width - element.width) * wide.picture.width, element.label).toBeLessThanOrEqual(2)
      expect(Math.abs(same.top - element.top) * wide.picture.height, element.label).toBeLessThanOrEqual(2)
    }
  }).toPass({ timeout: 10_000 })
  // Second t advances from YouTube theater to Fullscreen theater; third t returns to Default.
  await page.keyboard.press('t')
  await page.keyboard.press('t')
  await expect.poll(async () => (await layout(page)).picture.width).toBe(shown.picture.width)

  await page.getByRole('button', { name: 'Hide endscreen cards' }).click()
  await expect(videos.first()).toBeHidden()
  await expect(channel).toBeHidden()
  await page.getByRole('button', { name: 'Show endscreen cards' }).click()
  await expect(videos.first()).toBeVisible()

  const upper = await upperTileCenter(page)
  const href = await upper.tile.getAttribute('href')
  const target = new URL(href!, 'http://localhost').searchParams.get('v')
  expect(target).toBe('prevvid0002')
  await page.mouse.click(upper.x, upper.y)
  await expect.poll(() => new URL(page.url()).searchParams.get('v'), { timeout: 30_000 }).toBe(target)
  await startPlayback(page)
})

test('shows the elements in the miniplayer without Hide, where a click on a tile plays the video', async ({ page }) => {
  test.setTimeout(120_000)
  const video = await openVideo(page)
  await page.evaluate(() => {
    history.pushState(null, '', '/settings')
    dispatchEvent(new PopStateEvent('popstate'))
  })
  const mini = page.getByRole('complementary', { name: 'Miniplayer' })
  await expect(mini).toBeVisible({ timeout: 30_000 })
  const title = mini.locator('.dock-title')
  await expect(title).not.toBeEmpty({ timeout: 30_000 })
  const name = (await title.textContent())!
  await video.evaluate((element, seconds) => {
    const player = element as HTMLVideoElement
    player.pause()
    player.currentTime = seconds
  }, START + 10)

  const videos = page.getByRole('link', { name: /, video$/ })
  await expect(videos).toHaveCount(2)
  await expect(videos.first()).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('link', { name: /, channel$/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /endscreen cards$/ })).toHaveCount(0)
  expect(await paused(page)).toBe(true)

  const upper = await upperTileCenter(page)
  await page.mouse.move(upper.x, upper.y)
  await page.mouse.click(upper.x, upper.y)
  await expect.poll(() => paused(page), { timeout: 10_000 }).toBe(false)
  expect(await video.evaluate(element => (element as HTMLVideoElement).currentTime)).toBeGreaterThanOrEqual(START)
  await expect(title).toHaveText(name)
  expect(new URL(page.url()).pathname).toBe('/settings')
})

plainTest('shows the elements that a real video carries', { tag: '@youtube' }, async ({ page }) => {
  plainTest.setTimeout(240_000)
  await showAnnotations(page)
  await page.goto('/watch?v=g6Die8gVFn0')
  const video = await startPlayback(page, 120_000)
  await video.evaluate((element) => {
    const player = element as HTMLVideoElement
    player.pause()
    player.currentTime = 776
  })
  await expect(page.locator('[data-end-screen="elements"] .element').first()).toBeVisible({ timeout: 30_000 })
})
