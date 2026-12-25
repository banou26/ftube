import type { Locator } from '@playwright/test'

import { execFileSync } from 'node:child_process'

import { expect, hideFknNotice, test } from './test'

const EXPECTED_COMMIT_HASH = (
  process.env.VITE_APP_COMMIT_HASH
  || process.env.CF_PAGES_COMMIT_SHA
  || process.env.GITHUB_SHA
  || execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
).trim().slice(0, 7).toLowerCase()

test('shows the FTube short commit hash beside copyright in both desktop guide and mobile drawer', async ({ page }) => {
  await hideFknNotice(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/privacy')

  const guide = page.getByRole('navigation', { name: 'Guide', exact: true })
  const desktopCopy = guide.locator('.copyright')
  await expect(desktopCopy).toBeVisible()
  await expect(desktopCopy).toContainText('© 2026 FTube')
  const desktopVersion = desktopCopy.locator('[data-app-version]')
  await expect(desktopVersion).toBeVisible()
  await expect(desktopVersion).toHaveAttribute('data-app-version', EXPECTED_COMMIT_HASH)
  await expect(desktopVersion).toHaveAttribute('data-app-commit', EXPECTED_COMMIT_HASH)
  await expect(desktopVersion).toHaveText(EXPECTED_COMMIT_HASH)
  expect(await desktopCopy.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  const colour = (part: Locator) => part.evaluate(node => getComputedStyle(node).color)
  expect(await colour(desktopCopy), 'no paler than the links above it').toBe(await colour(guide.getByRole('link', { name: 'Privacy' })))

  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'Guide', exact: true }).click()
  const drawer = page.getByRole('dialog', { name: 'Guide', exact: true })
  await expect(drawer).toBeVisible()
  const mobileCopy = drawer.locator('.copyright')
  await expect(mobileCopy).toBeVisible()
  await expect(mobileCopy).toContainText('© 2026 FTube')
  const mobileVersion = mobileCopy.locator('[data-app-version]')
  await expect(mobileVersion).toBeVisible()
  await expect(mobileVersion).toHaveAttribute('data-app-version', EXPECTED_COMMIT_HASH)
  await expect(mobileVersion).toHaveAttribute('data-app-commit', EXPECTED_COMMIT_HASH)
  await expect(mobileVersion).toHaveText(EXPECTED_COMMIT_HASH)
  expect(await drawer.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
})
