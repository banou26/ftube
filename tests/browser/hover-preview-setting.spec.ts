import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

const PREVIEW_HARNESS = '/tests/browser/fixtures/preview-harness.tsx'

test('disabling Video preview on hover stops mouse previews across all 5 card surfaces while keeping keyboard preview and restore', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await hideFknNotice(page)
  await installMockPlayback(page)
  await installEngineHook(page, () => {
    const asked: unknown[][] = []
    Object.assign(window, { asked })
    return {
      call: ({ method, args, next }) => {
        if (method === 'prefetchPlayback') asked.push(args)
        return next(...args)
      },
    }
  })

  // Turn hover preview off through Settings UI.
  await page.goto('/settings?section=home')
  const checkbox = page.getByRole('main').getByRole('checkbox', { name: 'Video preview on hover', exact: true })
  await expect(checkbox).toBeVisible({ timeout: 30_000 })
  await expect(checkbox).toBeChecked()
  await checkbox.uncheck()
  await expect(checkbox).not.toBeChecked()

  // Surface 1 (Search VideoRow): mouse hover mounts no preview video, while explicit PreviewTriggerButton works.
  await page.goto('/results?search_query=mock')
  const searchRow = page.locator('article.result').first()
  await expect(searchRow.locator('a.thumb')).toBeVisible({ timeout: 30_000 })
  await searchRow.locator('a.thumb').hover()
  // a preview mounts its video with the hover, ahead of the wait to play it
  await page.waitForTimeout(100)
  await expect(searchRow.locator('video')).toHaveCount(0)
  await expect(searchRow.locator('[data-painted]')).toHaveCount(0)
  // the video under the pointer is asked for ahead instead, in a browser that never played one too
  expect(await page.evaluate(() => localStorage.getItem('yt-client:last-player'))).toBeNull()
  await expect.poll(() => page.evaluate(() => (window as unknown as { asked: unknown[][] }).asked)).toContainEqual(['dockvid0001', 'params-dockvid0001', { fastOnly: true }])

  const trigger = searchRow.locator('button[aria-label^="Preview "]')
  await trigger.focus()
  await page.keyboard.press('Enter')
  await expect(searchRow.locator('[data-painted]')).toBeVisible({ timeout: 20_000 })
  await expect(searchRow.locator('video')).toHaveCount(1)
  await searchRow.locator('button[aria-label^="Stop preview "]').press('Escape')
  await expect(searchRow.locator('[data-painted]')).toHaveCount(0)

  // Surfaces 2..5 (VideoCard, ShortsTile, VideoCardCompact, ChannelHome FeaturedVideo):
  // mouse hover mounts 0 videos and 0 moving animated thumbnails while hoverPreview is off.
  await page.evaluate(async (path) => {
    const mod = await import(path) as typeof import('./fixtures/preview-harness')
    mod.mountHoverSettingSurfaces()
  }, PREVIEW_HARNESS)

  const harness = page.locator('[data-preview-harness]')
  await expect(harness.locator('[data-hover-surface="channel-featured"] section.featured')).toBeVisible({ timeout: 20_000 })

  const hoverTargets = [
    harness.locator('[data-hover-surface="video-cards"] article a.thumb').nth(0),
    harness.locator('[data-hover-surface="video-cards"] article a.thumb').nth(1),
    harness.locator('[data-hover-surface="shorts-grid"] a.thumb').nth(0),
    harness.locator('[data-hover-surface="shorts-grid"] a.thumb').nth(1),
    harness.locator('[data-hover-surface="compact-card"] a.thumb').first(),
    harness.locator('[data-hover-surface="channel-featured"] .featured-thumb-wrap'),
  ]

  for (const target of hoverTargets) {
    await target.scrollIntoViewIfNeeded()
    await target.hover()
    await page.waitForTimeout(100)
    await expect(harness.locator('video')).toHaveCount(0)
    await expect(harness.locator('img.moving')).toHaveCount(0)
  }

  // Re-enabling Video preview on hover restores mouse hover previews, also where YouTube gives no inline params.
  await page.evaluate(async (path) => {
    const { updateSettings } = await import(path) as typeof import('../../src/settings')
    updateSettings({ hoverPreview: true })
  }, '/src/settings.ts')

  await page.mouse.move(0, 0)
  for (const [surface, thumb] of [['compact-card', 'a.thumb'], ['channel-featured', '.featured-thumb-wrap']]) {
    const card = harness.locator(`[data-hover-surface="${surface}"]`)
    await card.locator(thumb!).first().hover()
    await expect(card.locator('[data-painted]')).toBeVisible({ timeout: 20_000 })
  }

  await page.goto('/results?search_query=mock')
  const restoredRow = page.locator('article.result').first()
  await expect(restoredRow.locator('a.thumb')).toBeVisible({ timeout: 30_000 })
  await restoredRow.locator('a.thumb').hover()
  await expect(restoredRow.locator('[data-painted]')).toBeVisible({ timeout: 20_000 })
})
