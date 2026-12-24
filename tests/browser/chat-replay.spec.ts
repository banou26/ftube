import type { Page } from '@playwright/test'

import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { expect, plainTest, test } from './test'

// a 3:54 premiere whose chat replay runs from its start to past its end (read 2026-11-10)
const PREMIERE = 'fOT0BUpITw8'
// a playlist that holds it, from YTB-3's audit
const PLAYLIST = 'PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI'

// every line's author name carries its timestampText, the point of the video it was said at ('2:54', '-0:03')
const lineTimes = (page: Page) =>
  page.getByRole('region', { name: 'Chat replay', exact: true }).locator('.row .who[title]').evaluateAll((names) =>
    names.map((name) => {
      const stamp = name.getAttribute('title') ?? ''
      const seconds = stamp.replace('-', '').split(':').reduce((total, part) => total * 60 + Number(part), 0)
      return stamp.startsWith('-') ? -seconds : seconds
    }))

const playhead = (page: Page) =>
  page.locator('[data-player-root] video').evaluate((video) => (video as HTMLVideoElement).currentTime)

const seek = (page: Page, seconds: number) =>
  page.locator('[data-player-root] video').evaluate((video, to) => {
    (video as HTMLVideoElement).currentTime = to
  }, seconds)

// lines are shown, none said before `from` or after the playhead, and the newest within the 15 s before the playhead
const following = async (page: Page, from: number) => {
  const times = await lineTimes(page)
  const at = await playhead(page)
  const newest = Math.max(...times)
  return times.length > 0 && Math.min(...times) >= from && newest <= at + 1 && newest >= at - 15
}

test('a past premiere replays its chat in step with the video, through seeks back and forth', async ({ page }) => {
  await installMockPlayback(page)
  // a line every two seconds of the video, twenty to a page, and the first page begins a little before the point asked for
  await installEngineHook(page, () => ({
    call: async ({ method, args, next }) => {
      if (method === 'watch') return { ...await next(...args) as object, hasChatReplay: true }
      if (method !== 'liveChatReplay') return next(...args)
      const [, offsetMs, , cursor] = args as [string, number, string | undefined, string | undefined]
      const from = cursor ? Number(cursor) : Math.max(0, Math.floor(offsetMs / 2_000) - 5)
      return {
        items: Array.from({ length: 20 }, (_, index) => {
          const seconds = (from + index) * 2
          return {
            id: `line-${seconds}`, text: `Line at ${seconds}`, runs: [{ text: `Line at ${seconds}` }], offsetMs: seconds * 1_000,
            timestampText: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`,
            author: { id: 'UCviewer', name: 'Viewer' },
          }
        }),
        cursor: String(from + 20),
      }
    },
  }))
  await page.goto('/watch?v=dockvid0001')
  const open = page.getByRole('button', { name: 'Open panel' })
  await open.click({ timeout: 60_000 })
  const panel = page.getByRole('region', { name: 'Chat replay', exact: true })
  await expect(panel.getByRole('button', { name: 'Top chat replay' })).toBeVisible()
  await expect(open).toBeDisabled()

  // so far ahead that the lines from before the seek, which stay until the chat notices it, are too old to count
  await seek(page, 60)
  await expect.poll(() => following(page, 0)).toBe(true)
  // Replay now fills the active column below the tabs. One-line messages retain their original height.
  const header = (await page.locator('header[data-site-header]').boundingBox())!
  expect((await panel.boundingBox())?.height).toBeCloseTo(page.viewportSize()!.height - header.y - header.height - 76, 0)
  const rows = await panel.locator('.row').evaluateAll((lines) => lines.map((line) => line.getBoundingClientRect().height))
  expect(Math.min(...rows)).toBeCloseTo(32, 0)

  await seek(page, 150)
  // youtube.com skips the chat between the two points rather than paging through it to catch up
  const skipped: number[] = []
  await expect.poll(async () => {
    skipped.push(...(await lineTimes(page)).filter((time) => time > 100 && time < 135))
    return following(page, 100)
  }, { intervals: [200], message: 'the lines did not move to 2:30' }).toBe(true)
  expect(skipped).toEqual([])
  const ahead = Math.max(...await lineTimes(page))

  await seek(page, 30)
  await expect.poll(() => following(page, 0), { message: 'the lines did not move back to 0:30' }).toBe(true)
  expect(Math.max(...await lineTimes(page))).toBeLessThan(ahead)

  // and they keep following the playhead from there
  const before = Math.max(...await lineTimes(page))
  await expect.poll(async () => Math.max(...await lineTimes(page)), { timeout: 30_000 }).toBeGreaterThan(before)
  expect(Math.max(...await lineTimes(page))).toBeLessThanOrEqual(await playhead(page) + 1)

  await panel.getByRole('button', { name: 'Close' }).click()
  await expect(panel).toHaveCount(0)
  await expect(open).toBeEnabled()
})

plainTest('YouTube still gives a past premiere its chat', { tag: '@youtube' }, async ({ page }) => {
  await page.goto(`/watch?v=${PREMIERE}`)
  await page.getByRole('button', { name: 'Open panel' }).click({ timeout: 60_000 })
  await expect(page.getByRole('region', { name: 'Chat replay', exact: true }).locator('.row').first()).toBeVisible({ timeout: 60_000 })
})

plainTest('replay and the playlist share the column without losing the queue when switching tabs', async ({ page }) => {
  await page.goto(`/watch?v=${PREMIERE}&list=${PLAYLIST}`)
  const queue = page.getByRole('region', { name: 'Playlist queue' })
  await expect(queue).toBeVisible({ timeout: 120_000 })
  await page.getByRole('button', { name: 'Open panel' }).click({ timeout: 120_000 })
  const panel = page.getByRole('region', { name: 'Chat replay', exact: true })
  await expect(panel).toBeVisible()
  const tabs = page.getByRole('tablist', { name: 'Watch panels' })
  await expect(tabs.getByRole('tab', { name: 'Chat replay' })).toHaveAttribute('aria-selected', 'true')
  await expect(queue).toBeHidden()
  await tabs.getByRole('tab', { name: 'Suggestions', exact: true }).click()
  await expect(queue).toBeVisible()
  await expect(panel).toBeHidden()
  await tabs.getByRole('tab', { name: 'Chat replay' }).click()
  await expect(panel).toBeVisible()
  await expect(queue).toBeHidden()
})
