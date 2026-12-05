import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

const PREVIEW_HARNESS = '/tests/browser/fixtures/preview-harness.tsx'

test('Video preview on hover defaults on, shows labels only without notice text, persists across reload, updates summary, and is searchable', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await hideFknNotice(page)
  await page.goto('/settings?section=playback')

  const main = page.getByRole('main')
  const row = main.locator('[data-setting-row="hover-preview"]')
  const checkbox = main.getByRole('checkbox', { name: 'Video preview on hover', exact: true })
  await expect(checkbox).toBeVisible({ timeout: 30_000 })
  await expect(checkbox).toBeChecked()

  // Labels only: no sub-note or explanatory notice text in the row.
  await expect(row).toHaveText('Video preview on hover')
  await expect(row.locator('.sub-note')).toHaveCount(0)

  const details = main.locator('[data-playback-section="options"]')
  const summaryToggle = details.locator('> summary')
  await summaryToggle.click()
  await expect(details.locator('[data-playback-summary="options"]')).toContainText('Hover preview')

  await summaryToggle.click()
  await checkbox.uncheck()
  await expect(checkbox).not.toBeChecked()

  await summaryToggle.click()
  await expect(details.locator('[data-playback-summary="options"]')).not.toContainText('Hover preview')

  await page.reload()
  await expect(main.getByRole('checkbox', { name: 'Video preview on hover', exact: true })).not.toBeChecked()

  // Settings search resolves to Playback options and focuses the checkbox.
  await main.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'General', exact: true }).click()
  await expect(page).toHaveURL(/\/settings(?:\?section=general)?$/)

  const search = main.getByRole('combobox', { name: 'Search settings', exact: true })
  await search.fill('hover preview')
  const results = main.getByRole('listbox', { name: 'Matching settings' })
  const option = results.getByRole('option', { name: /Video preview on hover/ })
  await expect(option).toBeVisible()
  await option.click()

  await expect(page).toHaveURL(/\/settings\?section=playback$/)
  await expect(main.getByRole('checkbox', { name: 'Video preview on hover', exact: true })).toBeFocused()
})

test('disabling Video preview on hover stops mouse previews across all 5 card surfaces while keeping keyboard preview and restore', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await hideFknNotice(page)
  await installMockPlayback(page)

  // Turn hover preview off through Settings UI.
  await page.goto('/settings?section=playback')
  const checkbox = page.getByRole('main').getByRole('checkbox', { name: 'Video preview on hover', exact: true })
  await expect(checkbox).toBeVisible({ timeout: 30_000 })
  await checkbox.uncheck()
  await expect(checkbox).not.toBeChecked()

  // Surface 1 (Search VideoRow): mouse hover mounts no preview video, while explicit PreviewTriggerButton works.
  await page.goto('/results?search_query=mock')
  const searchRow = page.locator('article.result').first()
  await expect(searchRow.locator('a.thumb')).toBeVisible({ timeout: 30_000 })
  await searchRow.locator('a.thumb').hover()
  await page.waitForTimeout(800)
  await expect(searchRow.locator('video')).toHaveCount(0)
  await expect(searchRow.locator('[data-painted]')).toHaveCount(0)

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
    await page.waitForTimeout(800)
    await expect(harness.locator('video')).toHaveCount(0)
    await expect(harness.locator('img.moving')).toHaveCount(0)
  }

  // Re-enabling Video preview on hover restores mouse hover previews and moving thumbnails.
  await page.evaluate(async (path) => {
    const { updateSettings } = await import(path) as typeof import('../../src/settings')
    updateSettings({ hoverPreview: true })
  }, '/src/settings.ts')

  const compactThumb = harness.locator('[data-hover-surface="compact-card"] a.thumb').first()
  await page.mouse.move(0, 0)
  await compactThumb.hover()
  await expect(harness.locator('[data-hover-surface="compact-card"] img.moving')).toBeVisible()

  await page.goto('/results?search_query=mock')
  const restoredRow = page.locator('article.result').first()
  await expect(restoredRow.locator('a.thumb')).toBeVisible({ timeout: 30_000 })
  await restoredRow.locator('a.thumb').hover()
  await expect(restoredRow.locator('[data-painted]')).toBeVisible({ timeout: 20_000 })
})
