import type { Page } from '@playwright/test'

import { expect, hideFknNotice, test } from './test'

const openSettings = async (page: Page, path = '/settings') => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await hideFknNotice(page)
  await page.goto(path)
  const main = page.getByRole('main')
  await expect(main.getByRole('navigation', { name: 'Settings' })).toBeVisible({ timeout: 30_000 })
  return main
}

const verifySearchFlow = async (page: Page, width: number, height: number) => {
  await page.setViewportSize({ width, height })
  const main = await openSettings(page)
  const search = main.getByRole('combobox', { name: 'Search settings', exact: true })
  await expect(search).toBeVisible()
  await expect(search).toHaveAttribute('aria-expanded', 'false')

  await search.fill('captions')
  await expect(search).toHaveAttribute('aria-expanded', 'true')
  const firstActive = await search.getAttribute('aria-activedescendant')
  expect(firstActive).toBeTruthy()
  await expect(main.getByRole('status')).toContainText('matching settings')
  const results = main.getByRole('listbox', { name: 'Matching settings' })
  await expect(results).toBeVisible()
  await expect(results.getByRole('option', { name: /Always show captions/ })).toBeVisible()
  await search.press('ArrowDown')
  await expect(search).not.toHaveAttribute('aria-activedescendant', firstActive!)
  const nextActive = await search.getAttribute('aria-activedescendant')
  expect(nextActive).toBeTruthy()
  await expect(page.locator(`#${nextActive!}`)).toHaveAttribute('aria-selected', 'true')
  const subtitleLink = results.getByRole('option', { name: /Preferred subtitle language/ })
  await expect(subtitleLink).toBeVisible()

  if (width <= 420) {
    await expect.poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
  }

  await subtitleLink.click()
  await expect(page).toHaveURL(/\/settings\?section=subtitles&setting=captions-language$/)
  await expect(search).toHaveValue('')
  const preferredSelect = main.getByLabel('Preferred subtitle language', { exact: true })
  await expect(preferredSelect).toBeVisible()
  await expect(preferredSelect).toBeFocused()

  await search.fill('sleep')
  const sleepLink = results.getByRole('option', { name: /Enable sleep timer/ })
  await expect(sleepLink).toBeVisible()
  await sleepLink.click()
  await expect(page).toHaveURL(/\/settings\?section=playback&setting=sleep-timer-enabled$/)
  await expect(main.getByRole('checkbox', { name: 'Enable sleep timer', exact: true })).toBeFocused()

  await search.fill('accent')
  const accentLink = results.getByRole('option', { name: /Accent color/ })
  await expect(accentLink).toBeVisible()
  await accentLink.click()
  await expect(page).toHaveURL(/\/settings\?section=appearance&setting=custom-theme-color$/)
  await expect(main.getByLabel('Custom primary color hex', { exact: true })).toBeFocused()

  await search.fill('fullscreen')
  const fsLink = results.getByRole('option', { name: /Show fullscreen action buttons/ })
  await expect(fsLink).toBeVisible()
  await fsLink.click()
  await expect(page).toHaveURL(/\/settings\?section=player&setting=show-fullscreen-actions$/)
  await expect(main.getByRole('checkbox', { name: 'Show fullscreen action buttons', exact: true })).toBeFocused()

  // Clearing the query restores category browsing on the current section without navigating away
  await search.fill('captions')
  await expect(results).toBeVisible()
  await main.getByRole('button', { name: 'Clear settings search', exact: true }).click()
  await expect(search).toHaveValue('')
  await expect(search).toBeFocused()
  await expect(main.getByRole('checkbox', { name: 'Show fullscreen action buttons', exact: true })).toBeVisible()
  await expect(page).toHaveURL(/\/settings\?section=player&setting=show-fullscreen-actions$/)

  // Escape also clears the query and restores category browsing; unknown query shows clearable empty state
  await search.fill('no-such-setting-xyz')
  await expect(main.locator('.search-empty').getByText('No matching settings')).toBeVisible()
  await expect(main.getByRole('status')).toHaveText('No matching settings')
  await expect(search).toHaveAttribute('aria-expanded', 'false')
  await main.getByRole('button', { name: 'Clear search', exact: true }).click()
  await expect(search).toHaveValue('')
  await expect(search).toBeFocused()
  await expect(main.getByRole('checkbox', { name: 'Show fullscreen action buttons', exact: true })).toBeVisible()

  await search.fill('sleep')
  await expect(results).toBeVisible()
  await search.press('Escape')
  await expect(search).toHaveValue('')
  await expect(search).toBeFocused()
  await expect(main.getByRole('checkbox', { name: 'Show fullscreen action buttons', exact: true })).toBeVisible()

  // Pressing Enter selects the top result cleanly without leaving search open
  await search.fill('sleep')
  await expect(results).toBeVisible()
  await search.press('Enter')
  await expect(page).toHaveURL(/\/settings\?section=playback&setting=sleep-timer-enabled$/)
  await expect(search).toHaveValue('')
  await expect(main.getByRole('checkbox', { name: 'Enable sleep timer', exact: true })).toBeFocused()

  if (width <= 420) {
    await expect.poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
  }
}

test('searches settings by name or synonym, focuses selected controls, and restores categories on desktop', async ({ page }) => {
  await verifySearchFlow(page, 1440, 900)
})

test('searches settings by name or synonym without horizontal overflow on phone width', async ({ page }) => {
  await verifySearchFlow(page, 390, 844)
})

test('finds the close miniplayer on navigation setting by "miniplayer" and focuses its checkbox', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const main = await openSettings(page)
  const search = main.getByRole('combobox', { name: 'Search settings', exact: true })
  await search.fill('logo')
  const results = main.getByRole('listbox', { name: 'Matching settings' })
  await expect(results.getByRole('option', { name: /Close the miniplayer when navigating/ })).toBeVisible()
  await search.fill('miniplayer')
  const option = results.getByRole('option', { name: /Close the miniplayer when navigating/ })
  await expect(results.getByRole('option').first()).toHaveText(/Close the miniplayer when navigating/)
  await option.click()
  await expect(page).toHaveURL(/\/settings\?section=playback&setting=logo-closes-miniplayer$/)
  await expect(main.getByRole('checkbox', { name: 'Close the miniplayer when navigating', exact: true })).toBeFocused()
})
