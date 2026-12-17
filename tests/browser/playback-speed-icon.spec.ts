import type { Page } from '@playwright/test'

import { holdEnginePlayback } from './mock-engine'
import { expect, hideFknNotice, test } from './test'

const HARNESS = '/tests/browser/fixtures/player-customization-harness.tsx'
const SHORTS_HARNESS = '/tests/browser/fixtures/shorts-menu-harness.tsx'

test.beforeEach(async ({ page }) => {
  await hideFknNotice(page)
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
})

const mountPlayer = async (page: Page, width = 1200) => {
  await page.goto('/privacy')
  await page.evaluate(async ({ path, width }) => {
    const settingsPath = '/src/settings.ts'
    const { getSettings, updateSettings } = await import(settingsPath) as typeof import('../../src/settings')
    const base = getSettings().playerBarLayout
    updateSettings({
      playerBarLayout: {
        ...base,
        right: ['speed', 'settings', 'fullscreen'],
      },
      playerMenuHidden: [],
    })
    const mod = await import(path) as typeof import('./fixtures/player-customization-harness')
    mod.mountPlayerCustomizationHarness({ width })
  }, { path: HARNESS, width })
  const player = page.locator('[data-player-customization-harness]')
  await expect(player.locator('.bar')).toBeVisible()
  return player
}

test('player toolbar, settings menu, layout editor, and preview show the speedometer icon instead of numeric rate text', async ({ page }) => {
  const player = await mountPlayer(page)

  // Toolbar button renders the SVG icon without visible numeric rate text while retaining rate in accessibility metadata.
  const speedButton = player.getByRole('button', { name: 'Playback speed', exact: true })
  await expect(speedButton).toBeVisible()
  await expect(speedButton).toHaveText('')
  await expect(speedButton.locator('svg[data-speed-icon="true"]')).toBeVisible()
  await expect(speedButton).toHaveAccessibleDescription('1x')
  const buttonBox = (await speedButton.boundingBox())!
  expect(buttonBox.width).toBeCloseTo(48, 1)

  // Changing speed keeps the icon button textless and updates aria-description.
  await speedButton.click()
  const speedMenu = page.getByRole('menu', { name: 'Playback speed', exact: true })
  await expect(speedMenu).toBeVisible()
  await speedMenu.getByRole('button', { name: '1.5', exact: true }).click()
  await expect(speedButton).toHaveText('')
  await expect(speedButton).toHaveAccessibleDescription('1.5x')
  await expect(speedButton.locator('svg[data-speed-icon="true"]')).toBeVisible()
  await page.keyboard.press('Escape')

  // Player Settings menu row uses the same icon.
  await player.getByRole('button', { name: 'Settings', exact: true }).click()
  const settingsMenu = page.getByRole('menu', { name: 'Player settings', exact: true })
  const menuRow = settingsMenu.getByRole('menuitem', { name: /^Playback speed/ })
  await expect(menuRow.locator('svg[data-speed-icon="true"]')).toBeVisible()

  // Settings > Player preview and Customize player dialog (palette + placed toolbar chip) use the icon too.
  await page.goto('/settings?section=player')
  const previewSpeed = page.locator('[data-preview-control="speed"]')
  await expect(previewSpeed).toBeVisible()
  await expect(previewSpeed).toHaveText('')
  await expect(previewSpeed.locator('svg[data-speed-icon="true"]')).toBeVisible()

  await page.getByRole('button', { name: 'Edit player layout', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Customize player' })
  await expect(dialog).toBeVisible()
  const placed = dialog.locator('[data-placed-control="speed"]')
  await expect(placed).toHaveText('')
  await expect(placed.locator('svg[data-speed-icon="true"]')).toBeVisible()
  await expect(dialog.locator('[data-palette-control="speed"] svg[data-speed-icon="true"]')).toBeVisible()
})

test('Shorts More options menu uses the YouTube playback speed icon', async ({ page }) => {
  await holdEnginePlayback(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/privacy')
  await page.evaluate(async (path) => {
    const mod = await import(path) as { mountShortsMenuHarness: (mode: 'full' | 'tracks') => unknown }
    mod.mountShortsMenuHarness('full')
  }, SHORTS_HARNESS)
  const firstSlide = page.locator('[data-short-id="short-1"]')
  await expect(firstSlide).toBeVisible({ timeout: 15_000 })
  await firstSlide.locator('.top-bar').getByRole('button', { name: 'More options', exact: true }).click()
  const menu = page.getByRole('menu', { name: 'More options', exact: true })
  const row = menu.getByRole('menuitem', { name: /^Playback speed/ })
  await expect(row).toBeVisible()
  await expect(row.locator('svg[data-speed-icon="true"]')).toBeVisible()
})
