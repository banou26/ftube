import type { Page } from '@playwright/test'

import { installEngineHook } from './mock-engine'
import { expect, hideFknNotice, test } from './test'

const dragBy = async (page: Page, startX: number, startY: number, dx: number, dy = 0) => {
  await page.mouse.move(startX, startY)
  await page.mouse.down()
  await page.mouse.move(startX + dx, startY + dy, { steps: 12 })
  await page.mouse.up()
}

test.beforeEach(async ({ page }) => {
  await hideFknNotice(page)
  // off by default
  await page.addInitScript(() => localStorage.setItem('yt-client:feed-view', JSON.stringify({ hide: { homeMissed: false } })))
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await installEngineHook(page, () => {
    const channel = { id: 'UC_rail_1', name: 'Rail Channel' }
    const video = (id: string, title: string) => ({
      id,
      title,
      durationSeconds: 185,
      viewCount: '12K views',
      publishedText: '2 hours ago',
      badges: [],
      channel,
    })
    return {
      call: ({ method, next }) => {
        switch (method) {
          case 'session': return {
            signedIn: true,
            name: 'Viewer',
            handle: 'viewer',
            accounts: [{ id: 'UC_viewer', name: 'Viewer', selected: true }],
          }
          case 'unseenNotificationCount': return 0
          case 'subscribedChannels': return [channel]
          case 'history': return { sections: [], isPaused: false }
          case 'playlists': return { items: [], playlists: [] }
          case 'subscriptions':
            return {
              items: Array.from({ length: 10 }, (_, i) => video(`missed-${i}`, `Missed Video ${i}`)),
              posts: [],
              playlists: [],
            }
          case 'home':
            return {
              items: Array.from({ length: 6 }, (_, i) => video(`home-${i}`, `Home Video ${i}`)),
              shorts: Array.from({ length: 12 }, (_, i) => ({
                id: `short-${i}`,
                title: `Short Clip ${i}`,
                viewCount: '4K views',
                channel,
              })),
              playlists: [],
              chips: [{ id: 'ALL', label: 'All', selected: true }],
            }
          case 'watch':
            return {
              id: 'missed-0',
              title: 'Missed Video 0',
              viewCountText: '12K views',
              likeStatus: 'INDIFFERENT',
              related: [],
              relatedChips: [],
              descriptionRuns: [],
              hashtags: [],
              chapters: [],
              heatmap: [],
              cardTeasers: [],
              channel,
            }
          default: return next()
        }
      },
    }
  }, undefined)
})

test('homepage video rails with a right-scroll button can be dragged horizontally without triggering link navigation', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 })
  await page.goto('/')

  // 1. Video card rail ("In case you missed it")
  const missed = page.getByRole('region', { name: 'In case you missed it' })
  await expect(missed.getByRole('button', { name: 'More missed items', exact: true })).toBeVisible({ timeout: 30_000 })
  await expect(missed.getByRole('button', { name: 'Previous missed items', exact: true })).toHaveCount(0)

  const missedTrack = missed.locator('.track').first()
  const missedBox = (await missedTrack.boundingBox())!
  const firstMissedCardLink = missed.locator('.missed-video a.thumb').first()
  const linkBox = (await firstMissedCardLink.boundingBox())!
  const dragY = Math.round(linkBox.y + linkBox.height / 2)
  const dragStartX = Math.round(missedBox.x + Math.min(missedBox.width - 80, 420))

  const waitSettled = () => missedTrack.evaluate(el => new Promise<number>(resolve => {
    let last = el.scrollLeft
    let stable = 0
    const tick = () => {
      if (Math.abs(el.scrollLeft - last) <= 0.5) stable += 1
      else {
        last = el.scrollLeft
        stable = 0
      }
      if (stable >= 4) resolve(el.scrollLeft)
      else requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }))

  // Drag left to scroll right (starting directly inside a card area).
  await dragBy(page, dragStartX, dragY, -260)
  await expect.poll(() => missedTrack.evaluate(el => el.scrollLeft)).toBeGreaterThan(150)
  await expect(missed.getByRole('button', { name: 'Previous missed items', exact: true })).toBeVisible()
  await expect(page).toHaveURL('/')
  const settledRight = await waitSettled()
  expect(settledRight).toBeGreaterThan(150)

  // Dragging back right scrolls toward 0 without navigating.
  await dragBy(page, Math.round(missedBox.x + 160), dragY, 220)
  await expect.poll(() => missedTrack.evaluate(el => el.scrollLeft)).toBeLessThan(settledRight - 100)
  await expect(page).toHaveURL('/')
  const settledBack = await waitSettled()

  // Vertical mouse wheel scrolls the page normally without scrolling the rail horizontally.
  const currentMissedBox = (await missedTrack.boundingBox())!
  await page.mouse.move(
    Math.round(currentMissedBox.x + currentMissedBox.width / 2),
    Math.round(currentMissedBox.y + currentMissedBox.height / 2),
  )
  await page.mouse.wheel(0, 180)
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0)
  await expect.poll(() => missedTrack.evaluate(el => el.scrollLeft)).toBe(settledBack)

  // 2. Shorts rail on Home
  const shorts = page.getByRole('region', { name: 'Shorts' })
  await expect(shorts.getByRole('button', { name: 'More shorts', exact: true })).toBeVisible()
  const shortsTrack = shorts.locator('.track').first()
  const shortsBox = (await shortsTrack.boundingBox())!
  await shortsTrack.scrollIntoViewIfNeeded()
  const refreshedShortsBox = (await shortsTrack.boundingBox())!
  await dragBy(
    page,
    Math.round(refreshedShortsBox.x + Math.min(refreshedShortsBox.width - 80, 420)),
    Math.round(refreshedShortsBox.y + 120),
    -260,
  )
  await expect.poll(() => shortsTrack.evaluate(el => el.scrollLeft)).toBeGreaterThan(150)
  await expect(shorts.getByRole('button', { name: 'Previous shorts', exact: true })).toBeVisible()
  await expect(page).toHaveURL('/')
  expect(shortsBox.width).toBeGreaterThan(0)

  // 3. Normal click (without drag) still navigates to /watch.
  await page.evaluate(() => window.scrollTo(0, 0))
  await firstMissedCardLink.scrollIntoViewIfNeeded()
  await firstMissedCardLink.click()
  await expect(page).toHaveURL(/\/watch\?v=missed-/)
})
