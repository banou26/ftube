import { expect, test } from './test'

test('YouTube still answers the filter of a youtube.com link with playlists alone', { tag: '@youtube' }, async ({ page }) => {
  test.setTimeout(240_000)
  await page.goto('/results?search_query=lofi&sp=EgIQAw%253D%253D')
  await expect(page.locator('main .results a.playlist-thumb').first()).toBeVisible({ timeout: 120_000 })
  await expect(page.locator('main .results > :not(.result-placeholder)').filter({ hasNot: page.locator('a.playlist-thumb') })).toHaveCount(0)
})
