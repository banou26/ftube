import { expect, test } from './test'

const HARNESS = '/tests/browser/fixtures/search-correction-harness.tsx'

test('shows spelling corrections, verbatim search instead link, editable query, and empty notices (APP-1067)', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/privacy')

  const host = page.locator('[data-search-correction-harness="true"]')
  await expect(async () => {
    if (await host.count() === 0) {
      await page.evaluate(async ([path]) => {
        const mod = await import(path!) as typeof import('./fixtures/search-correction-harness')
        mod.mountSearchCorrectionHarness()
      }, [HARNESS])
    }
    await expect(host).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 30_000 })

  const banner = host.locator('.search-correction')
  await expect(banner).toContainText('Showing results for')
  await expect(banner.getByRole('link', { name: 'minecraft', exact: true })).toBeVisible()
  await expect(banner).toContainText('Search instead for')
  await expect(host.locator('h1')).toHaveText('Showing results for minecraft instead of mincraft')

  const searchBox = host.locator('header form[role="search"] input[name="search_query"]')
  await expect(searchBox).toHaveValue('mincraft')

  // Switching to verbatim search sets exact=1 and displays Did you mean
  await banner.getByRole('link', { name: 'mincraft', exact: true }).click()
  await expect.poll(() => page.evaluate(() => location.search)).toBe('?search_query=mincraft&exact=1')
  await expect(banner).toContainText('Did you mean:')
  await expect(host.getByText('Mincraft exact typo result')).toBeVisible()
  await expect(host.locator('h1')).toHaveText('Results for mincraft')
  await expect(searchBox).toHaveValue('mincraft')

  // Clicking the corrected query switches cleanly to an ordinary match with no banner
  await banner.getByRole('link', { name: 'minecraft', exact: true }).click()
  await expect.poll(() => page.evaluate(() => location.search)).toBe('?search_query=minecraft')
  await expect(banner).toHaveCount(0)
  await expect(host.locator('h1')).toHaveText('Results for minecraft')
  await expect(host.getByText('Ordinary match for minecraft')).toBeVisible()

  // Explicit empty search notice renders YouTube's empty state message
  await searchBox.fill('"zxqvnvxxqq7459201845"')
  await searchBox.press('Enter')
  const emptyNotice = host.locator('.empty-notice')
  await expect(emptyNotice).toBeVisible()
  await expect(emptyNotice).toContainText('No results found')
  await expect(emptyNotice).toContainText('Try different keywords or remove search filters')
})
