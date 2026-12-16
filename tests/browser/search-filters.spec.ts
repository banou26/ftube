import type { Page } from '@playwright/test'

import { expect, test } from './test'

test.use({ colorScheme: 'light' })

const menu = async (page: Page, label: string) => {
  await page.getByRole('group', { name: 'Search filters' }).getByRole('button', { name: new RegExp(`^${label}`) }).click()
  const panel = page.getByRole('menu', { name: label, exact: true })
  await expect(panel).toBeVisible()
  return panel
}

test('five search menus remain visible across choices with Relevance as the default', async ({ page }) => {
  test.setTimeout(240_000)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/results?search_query=lofi')
  const groups = page.getByRole('group', { name: 'Search filters' })
  await expect(groups.locator('button small')).toHaveText(['Type', 'Upload date', 'Duration', 'Features', 'Sort by'])
  await expect((await menu(page, 'Type')).getByRole('menuitemradio')).toHaveText(['Videos', 'Shorts', 'Channels', 'Playlists', 'Movies'])
  await expect((await menu(page, 'Duration')).getByRole('menuitemradio')).toHaveText(['Under 1 minute', '1 to 4 minutes', '4 to 20 minutes', 'Over 20 minutes'])
  const features = await menu(page, 'Features')
  await expect(features.getByRole('menuitemcheckbox', { name: 'Subtitles/CC' })).toBeVisible()
  await expect(features.getByRole('menuitemcheckbox', { name: '360°' })).toBeVisible()
  const sort = await menu(page, 'Sort by')
  const relevance = sort.getByRole('menuitemradio', { name: 'Relevance' })
  await expect(relevance).toHaveAttribute('aria-checked', 'true')
  await sort.getByRole('menuitemradio', { name: 'Popularity' }).click()
  await expect(page).toHaveURL(/[?&]sort=POPULARITY/)
  await expect(groups).toBeVisible()
  await menu(page, 'Sort by')
  await expect(sort.getByRole('menuitemradio', { name: 'Popularity' })).toHaveAttribute('aria-checked', 'true')
  await expect(relevance).toHaveAttribute('aria-checked', 'false')
  await relevance.click()
  await expect(page).not.toHaveURL(/sort=/)
})

test('a youtube.com filter link keeps its filter, and the next pick writes it readable', async ({ page }) => {
  test.setTimeout(240_000)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/results?search_query=lofi&sp=EgIQAw%253D%253D')
  await expect(page.locator('main .results a.playlist-thumb').first()).toBeVisible({ timeout: 120_000 })
  await expect(page.locator('main .results > :not(.result-placeholder)').filter({ hasNot: page.locator('a.playlist-thumb') })).toHaveCount(0)
  const type = await menu(page, 'Type')
  await expect(type.getByRole('menuitemradio', { name: 'Playlists' })).toHaveAttribute('aria-checked', 'true')
  await (await menu(page, 'Sort by')).getByRole('menuitemradio', { name: 'Popularity' }).click()
  await expect(page).toHaveURL(/[?&]type=PLAYLIST/)
  await expect(page).toHaveURL(/[?&]sort=POPULARITY/)
  await expect(page).not.toHaveURL(/[?&]sp=/)
})

test('an unknown or wrongly cased filter value is ignored rather than shown as an error', async ({ page }) => {
  test.setTimeout(240_000)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/results?search_query=lofi+playlist&type=playlist&features=hd')
  await expect(page.locator('main .results a[href]').first()).toBeVisible({ timeout: 120_000 })
  await expect(page.locator('main .status')).toHaveCount(0)
  await expect(page.getByRole('group', { name: 'Search filters' }).locator('strong'))
    .toHaveText(['All', 'All', 'All', 'All', 'Relevance'])
})
