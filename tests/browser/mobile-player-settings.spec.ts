import type { Page } from '@playwright/test'

import { expect, test } from './test'

const HARNESS = '/tests/browser/fixtures/mobile-player-settings-harness.tsx'

const mountHarness = async (page: Page) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/privacy')
  const host = page.locator('[data-mobile-player-settings-harness]')
  await expect(async () => {
    if (await host.count() === 0) {
      await page.evaluate(async (path) => {
        const mod = await import(path) as typeof import('./fixtures/mobile-player-settings-harness')
        mod.mountMobilePlayerSettingsHarness()
      }, HARNESS)
    }
    await expect(host.locator('.bar')).toBeVisible({ timeout: 5_000 })
    await expect(host.getByRole('button', { name: 'Settings', exact: true })).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 60_000 })
  return host
}

test('renders player settings as a bottom sheet on phone viewports and as a popup on desktop (APP-1194)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const host = await mountHarness(page)

  // On phone width, Settings opens a bottom sheet portaled to body instead of clipping inside the 16:9 player box.
  await host.getByRole('button', { name: 'Settings', exact: true }).click()
  const sheet = page.locator('[data-player-settings-sheet="true"]')
  await expect(sheet).toBeVisible()
  await expect(sheet).toHaveAttribute('role', 'menu')
  await expect(page.locator('[data-player-settings-sheet-backdrop="true"]')).toBeVisible()
  await expect.poll(() => page.evaluate(() => document.documentElement.style.overflow)).toBe('hidden')

  const box = (await sheet.boundingBox())!
  const playerBox = (await host.boundingBox())!
  expect(box.y).toBeGreaterThan(playerBox.y + playerBox.height * 0.5)
  expect(box.y + box.height).toBeGreaterThan(700)
  expect(box.y + box.height).toBeLessThanOrEqual(844)
  expect(box.width).toBeGreaterThan(340)

  // Verify modal focus moved inside the sheet and Tab stays trapped within it.
  await expect.poll(() => page.evaluate(() => Boolean(document.querySelector('[data-player-settings-sheet="true"]')?.contains(document.activeElement)))).toBe(true)
  await page.keyboard.press('Tab')
  await expect.poll(() => page.evaluate(() => Boolean(document.querySelector('[data-player-settings-sheet="true"]')?.contains(document.activeElement)))).toBe(true)

  // the sheet is dark over a light page too, and so are its buttons
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'light')
  const editLayout = sheet.getByRole('button', { name: 'Edit player layout' })
  await expect(editLayout).toHaveCSS('color', 'rgb(255, 255, 255)')
  await expect(editLayout).toHaveCSS('background-color', 'rgb(39, 39, 39)')
  await editLayout.hover()
  await expect(editLayout).toHaveCSS('background-color', 'rgb(63, 63, 63)')

  await sheet.getByRole('menuitem', { name: 'More options' }).click()
  await expect(sheet.getByRole('menuitemcheckbox', { name: /^Ambient mode/ }).locator('.menu-switch')).toHaveCSS('background-color', 'rgb(255, 194, 26)')
  await sheet.getByRole('button', { name: 'Back', exact: true }).click()

  // Navigate to Quality submenu, verify clean choices without duplicate ChevronLeft menuitem, and go back.
  await sheet.getByRole('menuitem', { name: /^Quality/ }).click()
  const qualitySheet = page.getByRole('menu', { name: 'Quality', exact: true })
  await expect(qualitySheet).toBeVisible()
  await expect(qualitySheet.getByRole('menuitem', { name: '1080p', exact: true })).toBeVisible()
  await expect.poll(() => page.evaluate(() => Boolean(document.querySelector('[data-player-settings-sheet="true"]')?.contains(document.activeElement)))).toBe(true)
  await qualitySheet.getByRole('button', { name: 'Back to previous menu', exact: true }).click()
  await expect(page.getByRole('menu', { name: 'Player settings', exact: true })).toBeVisible()
  await expect.poll(() => page.evaluate(() => Boolean(document.querySelector('[data-player-settings-sheet="true"]')?.contains(document.activeElement)))).toBe(true)

  // Navigate to Playback speed submenu, click directly over the underlying target to confirm backdrop absorbs pointerdown/click, and confirm overflow restores.
  await page.getByRole('menu', { name: 'Player settings', exact: true }).getByRole('menuitem', { name: /^Playback speed/ }).click()
  await expect(page.getByRole('menu', { name: 'Playback speed', exact: true })).toBeVisible()
  await expect(page.getByRole('menu', { name: 'Playback speed', exact: true }).getByRole('slider', { name: 'Playback speed' })).toBeVisible()
  const targetBox = (await page.locator('[data-underlying-target]').boundingBox())!
  await page.locator('[data-player-settings-sheet-backdrop="true"]').click({
    position: { x: targetBox.x + targetBox.width / 2, y: targetBox.y + targetBox.height / 2 },
  })
  await expect(sheet).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => document.documentElement.style.overflow)).toBe('')
  expect(await page.evaluate(() => (window as unknown as { __backdropLeakedClicks?: number }).__backdropLeakedClicks ?? 0)).toBe(0)

  // Reopen and verify Escape dismisses the mobile sheet and restores focus to the Settings button.
  await host.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(sheet).toBeVisible()
  await expect.poll(() => page.evaluate(() => Boolean(document.querySelector('[data-player-settings-sheet="true"]')?.contains(document.activeElement)))).toBe(true)
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => document.documentElement.style.overflow)).toBe('')
  await expect(host.getByRole('button', { name: 'Settings', exact: true })).toBeFocused()

  // Resize to desktop width and confirm Settings reverts to the existing anchored popup.
  await page.setViewportSize({ width: 1280, height: 800 })
  await host.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page.getByRole('menu', { name: 'Player settings', exact: true })).toBeVisible()
  await expect(page.locator('[data-player-settings-sheet="true"]')).toHaveCount(0)
})
