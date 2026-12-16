import { expect, test } from './test'

const HARNESS = '/tests/browser/fixtures/search-filter-memory-harness.tsx'

test('remembers search filters across queries, supports Clear filters, respects Hide Shorts, and documents scope in Settings (APP-1051)', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/privacy')

  const host = page.locator('[data-search-memory-harness="true"]')
  await expect(async () => {
    if (await host.count() === 0) {
      await page.evaluate(async ([path]) => {
        const mod = await import(path!) as typeof import('./fixtures/search-filter-memory-harness')
        const api = mod.mountSearchFilterMemoryHarness()
        ;(window as unknown as { __searchMemory?: unknown }).__searchMemory = api
      }, [HARNESS])
    }
    await expect(host).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 30_000 })

  await expect(host.getByText('Result for initial')).toBeVisible()
  await expect(host.getByRole('link', { name: 'Clear filters', exact: true })).toHaveCount(0)

  // 1. Apply Upload date + Duration via persistent filters and verify both persist into subsequent header search.
  const upload = host.getByRole('button', { name: /^Upload date/ })
  const duration = host.getByRole('button', { name: /^Duration/ })
  const type = host.getByRole('button', { name: /^Type/ })
  await upload.click()
  await page.getByRole('menuitemradio', { name: 'This month', exact: true }).click()
  await expect.poll(() => page.evaluate(() => location.search)).toContain('upload_date=MONTH')

  await duration.click()
  await page.getByRole('menuitemradio', { name: '4 to 20 minutes', exact: true }).click()
  await expect.poll(() => page.evaluate(() => location.search)).toContain('duration=FOUR_TO_TWENTY_MINS')
  await expect(host.getByRole('link', { name: 'Clear filters', exact: true })).toBeVisible()

  // Submit a new query in the Header search box -> remembered filters carry over automatically.
  const searchBox = host.locator('header form[role="search"] input[name="search_query"]')
  await searchBox.fill('cooking')
  await searchBox.press('Enter')
  await expect(host.getByText('Result for cooking')).toBeVisible()
  await expect.poll(() => page.evaluate(() => location.search)).toBe('?search_query=cooking&upload_date=MONTH&duration=FOUR_TO_TWENTY_MINS')

  // Refinement chips on the Search page also preserve remembered filters.
  const refinement = host.getByRole('link', { name: 'cooking live', exact: true })
  await expect(refinement).toHaveAttribute('href', /upload_date=MONTH/)
  await refinement.click()
  await expect(host.getByText('Result for cooking live')).toBeVisible()
  await expect.poll(() => page.evaluate(() => location.search)).toBe('?search_query=cooking+live&upload_date=MONTH&duration=FOUR_TO_TWENTY_MINS')

  // 2. Clicking Clear filters clears URL parameters and clears stored filter memory.
  await host.getByRole('link', { name: 'Clear filters', exact: true }).click()
  await expect.poll(() => page.evaluate(() => location.search)).toBe('?search_query=cooking+live')
  await expect(host.getByRole('link', { name: 'Clear filters', exact: true })).toHaveCount(0)

  await searchBox.fill('music')
  await searchBox.press('Enter')
  await expect(host.getByText('Result for music')).toBeVisible()
  await expect.poll(() => page.evaluate(() => location.search)).toBe('?search_query=music')

  // 3. Remember Shorts filter + This week via persistent filters, then enable Hide Shorts in Settings and verify scope text + Shorts strip.
  await upload.click()
  await page.getByRole('menuitemradio', { name: 'This week', exact: true }).click()
  await type.click()
  await page.getByRole('menuitemradio', { name: 'Shorts', exact: true }).click()
  await expect.poll(() => page.evaluate(() => location.search)).toContain('type=SHORTS')

  // Navigate to Settings via the Filters -> wait until Hide Shorts toggle is visible.
  await page.evaluate(() => {
    history.pushState(null, '', '/settings?section=general')
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
  await expect(host.getByText('Applies to Home, Subscriptions, Search results and filters, channel pages, Watch Up Next, and History. Direct Shorts links still open.')).toBeVisible()
  await host.getByRole('checkbox', { name: 'Hide Shorts', exact: true }).check()

  // New search from Header while Hide Shorts is active omits Shorts filter while keeping This week.
  await searchBox.fill('cars')
  await searchBox.press('Enter')
  await expect(host.getByText('Result for cars')).toBeVisible()
  await expect(host.getByText('Short for cars')).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => location.search)).toBe('?search_query=cars&upload_date=WEEK')

  await type.click()
  await expect(page.getByRole('menuitemradio', { name: 'Shorts', exact: true })).toHaveCount(0)
  await expect(page.getByRole('menuitem', { name: 'Hide Shorts settings' })).toHaveAttribute('href', '/settings?section=general')
})
