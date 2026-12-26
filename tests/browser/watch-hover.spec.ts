import type { Locator } from '@playwright/test'

import type { WatchHarnessOptions } from './fixtures/watch-harness'

import { expect, hideFknNotice, test } from './test'

const HARNESS = '/tests/browser/fixtures/watch-harness.tsx'
const CRIMSON_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#e11d48"/></svg>'
const BLUE_THUMB = `data:image/svg+xml;charset=utf-8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#2563eb"/></svg>')}`

const mountWatch = async (page: import('@playwright/test').Page, options: WatchHarnessOptions) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.route('https://i.ytimg.com/vi/*/hqdefault.jpg', route =>
    route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      headers: { 'access-control-allow-origin': '*' },
      body: CRIMSON_SVG,
    }))
  await hideFknNotice(page)
  await page.goto('/privacy')
  const host = page.locator('[data-watch-harness]')
  await expect(async () => {
    if (await host.count() === 0) {
      await page.evaluate(async ([path, opts]) => {
        const mod = await import(path) as typeof import('./fixtures/watch-harness')
        mod.mountWatchHarness(opts)
      }, [HARNESS, options] as const)
    }
    await expect(host).toBeAttached({ timeout: 5_000 })
  }).toPass({ timeout: 60_000 })
  await expect(host.locator('.about')).toBeVisible({ timeout: 15_000 })
  return host
}

test('tints collapsed description and compact related card on hover and shows the exact view total over the video information', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  const host = await mountWatch(page, {
    videoId: 'watch-hover-1',
    viewCountText: '42,258 views',
    publishedDateText: 'Nov 26, 2026',
    relatedThumbnail: BLUE_THUMB,
  })

  const desc = host.locator('.about > div.collapsed')
  const facts = host.getByRole('group', { name: 'Video information' })
  const tooltip = facts.getByRole('tooltip', { includeHidden: true })
  await expect(desc).toBeVisible()
  await expect(facts.locator('.published')).toHaveText('Nov 26, 2026')
  await expect(tooltip).toHaveText('42,258 views • Nov 26, 2026')
  expect(await tooltip.evaluate(el => getComputedStyle(el).visibility)).toBe('hidden')

  await facts.hover()
  await expect.poll(() => tooltip.evaluate(el => getComputedStyle(el).visibility)).toBe('visible')
  const tint = (card: Locator) => card.evaluate((el) => {
    const { opacity, backgroundImage } = getComputedStyle(el, '::before')
    return `${opacity} ${backgroundImage}`
  })
  await desc.hover()
  await expect.poll(() => tint(desc)).toMatch(/^0\.13 url\("https:\/\/i\.ytimg\.com\/vi\/watch-hover-1\//)

  const relatedCard = host.locator('aside.secondary article').first()
  await expect(relatedCard).toBeVisible()
  await relatedCard.hover()
  await expect.poll(() => tint(relatedCard)).toMatch(/^0\.13 url\("data:image\/svg/)
  await expect.poll(() => tint(desc)).toBe('0 none')

  // Exact totals remain available when the description expands.
  await desc.getByRole('button', { name: 'Show more', exact: true }).click()
  await expect(facts.locator('.views')).toHaveAttribute('aria-label', '42,258 views')
  await expect(host.locator('.about > div.collapsed')).toHaveCount(0)
})
