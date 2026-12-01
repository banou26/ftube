import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

test('empty Downloads Find a video button focuses search via keyboard on phone and desktop, submits, and opens a downloadable video', async ({ page }) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))

  await hideFknNotice(page)
  await installMockPlayback(page)

  for (const scheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
      await page.setViewportSize(viewport)
      await page.goto('/downloads')

      await expect(page.getByText(/No downloads yet/)).toBeVisible({ timeout: 30_000 })
      const action = page.getByRole('button', { name: 'Find a video', exact: true })
      await expect(action).toBeVisible()

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      expect(overflow, `empty Downloads overflows at ${viewport.width}px (${scheme})`).toBe(0)

      await action.focus()
      await expect(action).toBeFocused()
      await page.keyboard.press(scheme === 'dark' ? 'Enter' : 'Space')

      const searchInput = page.locator('header form[role="search"] input[name="search_query"]')
      await expect(searchInput).toBeVisible()
      await expect(searchInput).toBeFocused()
      await expect(searchInput).toHaveValue('')
      if (viewport.width <= 656) {
        await expect(page.locator('header')).toHaveClass(/search-open/)
      }

      const query = `download-${scheme}-${viewport.width}`
      await page.keyboard.type(query)
      await page.keyboard.press('Enter')

      await expect(page).toHaveURL(/\/results\?search_query=/)
      const resultLink = page.getByRole('link', { name: /First Search Video/ }).first()
      await expect(resultLink).toBeVisible({ timeout: 30_000 })
      await resultLink.click()

      await expect(page).toHaveURL(/\/watch\?v=dockvid0001/)
      await expect(page.getByRole('button', { name: 'Download', exact: true })).toBeVisible({ timeout: 30_000 })
    }
  }

  expect(errors).toEqual([])
})

test('touch tap on Find a video at phone width opens and focuses Search immediately for typing', async ({ browser }) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  const touchContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  })
  try {
    const page = await touchContext.newPage()
    page.on('pageerror', error => errors.push(error.message))

    await hideFknNotice(page)
    await installMockPlayback(page)

    await page.goto('/downloads')
    const action = page.getByRole('button', { name: 'Find a video', exact: true })
    await expect(action).toBeVisible({ timeout: 30_000 })
    await action.tap()

    const searchInput = page.locator('header form[role="search"] input[name="search_query"]')
    await expect(page.locator('header')).toHaveClass(/search-open/)
    await expect(searchInput).toBeVisible()
    await expect(searchInput).toBeFocused()

    await page.keyboard.type('tap-query')
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/\/results\?search_query=tap-query/)
    const resultLink = page.getByRole('link', { name: /First Search Video/ }).first()
    await expect(resultLink).toBeVisible({ timeout: 30_000 })
    await resultLink.click()
    await expect(page.getByRole('button', { name: 'Download', exact: true })).toBeVisible({ timeout: 30_000 })
  } finally {
    await touchContext.close()
  }

  expect(errors).toEqual([])
})
