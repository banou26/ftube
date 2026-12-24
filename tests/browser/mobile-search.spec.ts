import type { Page } from '@playwright/test'

import { expect, test } from './test'

const mountMobileSearch = async (page: Page, width: number) => {
  await page.setViewportSize({ width, height: 844 })
  await page.goto('/privacy?search_query=NASA')
  await page.evaluate(async () => {
    const harness = '/tests/browser/fixtures/mobile-search-harness.tsx'
    const { mountMobileSearch } = await import(harness) as { mountMobileSearch: () => void }
    mountMobileSearch()
  })
  const root = page.locator('[data-mobile-search-harness]')
  await expect(root.locator('article.result').first()).toBeVisible({ timeout: 60_000 })
  return root
}

const docHorizontalOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

const WIDTHS = [320, 390, 412]

test('mobile search constrains layout at 320, 390 and 412px while keeping filter and shelf horizontal scrolling', async ({ page }) => {
  const root = await mountMobileSearch(page, WIDTHS[0]!)
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 844 })
    await expect.poll(() => docHorizontalOverflow(page), `document overflows horizontally at ${width}px`).toBe(0)
  }

  // Expanding a ChapterStrip on a mobile row must also stay inside the viewport.
  const chapterToggle = root.locator('article.result').first().getByRole('button', { name: /chapters/i })
  await chapterToggle.scrollIntoViewIfNeeded()
  await chapterToggle.click()
  await expect(root.locator('.cards .track').first()).toBeVisible()

  const filterTrack = root.locator('.filter-chips')
  const liveChip = filterTrack.getByRole('link', { name: 'Live', exact: true })
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 844 })
    await expect.poll(() => docHorizontalOverflow(page), `expanded chapters caused horizontal overflow at ${width}px`).toBe(0)

    // The filter chip row and the shelves (carousel, Shorts shelf, SearchCard rail) scroll by themselves, so the last item stays reachable.
    const shelves = ['People also search for', 'Shorts', 'DeepSpaceObservatoryContinuousChannelTitle'].map((name) => {
      const track = root.getByRole('region', { name, exact: true }).locator('.track').first()
      return { name, track, last: track.locator('> *').last() }
    })
    for (const { name, track, last } of [{ name: 'The filter chips', track: filterTrack, last: liveChip }, ...shelves]) {
      await track.scrollIntoViewIfNeeded()
      const { scrollWidth, clientWidth } = await track.evaluate((el) => {
        el.scrollTo({ left: el.scrollWidth, behavior: 'instant' })
        return { scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }
      })
      expect(scrollWidth, `${name} should scroll horizontally at ${width}px`).toBeGreaterThan(clientWidth)
      const box = (await last.boundingBox())!
      expect(box.x, `${name} at ${width}px`).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width, `${name} at ${width}px`).toBeLessThanOrEqual(width + 1)
    }
  }

  // Touch-clickable after scrolling to the last filter chip and last carousel card.
  expect((await liveChip.boundingBox())!.width).toBeGreaterThan(20)
  await liveChip.click()
  await expect(page).toHaveURL(/features=LIVE/)
  expect(await docHorizontalOverflow(page)).toBe(0)
})

test('preserves 360px carousel card width and 364px step at 412, 632 and 1280px', async ({ page }) => {
  const root = await mountMobileSearch(page, 412)
  const cards = root.getByRole('region', { name: 'People also search for', exact: true }).locator('article')
  for (const width of [412, 632, 1280]) {
    await page.setViewportSize({ width, height: 844 })
    await expect.poll(async () => {
      const [first, second] = [(await cards.nth(0).boundingBox())!, (await cards.nth(1).boundingBox())!]
      return [first.width, second.x - first.x]
    }, `at ${width}px`).toEqual([360, 364])
  }
})
