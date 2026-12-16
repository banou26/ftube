import type { Locator, Page } from '@playwright/test'

import { PLAYER_SETTINGS_MENU_ITEMS } from '../../src/player/control-layout'
import { expect, hideFknNotice, test } from './test'

const button = (root: Page | Locator, name: string) => root.getByRole('button', { name, exact: true })
const controls = ['frameGeneration', 'annotations', 'timedComments', 'ambientMode', 'stickyOnScroll', 'stableVolume'] as const
const pickers = ['audioTrack', 'audioChannel', 'subtitles', 'sleepTimer'] as const

test.beforeEach(async ({ page }) => {
  await hideFknNotice(page)
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
})

const mount = async (page: Page, width = 1200, gpu = true) => {
  await page.addInitScript(enabled => {
    // This harness only exercises the switch. Real interpolation has its own playback tests.
    Object.defineProperty(navigator, 'gpu', { configurable: true, value: enabled ? {} : undefined })
  }, gpu)
  await page.goto('/privacy')
  await page.evaluate(async ({ width, controls, pickers, items }) => {
    const settingsPath = '/src/settings.ts'
    const { updateSettings } = await import(settingsPath) as typeof import('../../src/settings')
    updateSettings({
      playerBarLayout: { left: ['play', ...controls], right: [...pickers, 'speed', 'quality'], hidden: ['settings'] },
      playerMenuHidden: items,
      annotations: false, timedComments: false, frameGeneration: false, stableVolume: false, sleepTimerEnabled: true,
    })
    const path = '/tests/browser/fixtures/player-customization-harness.tsx'
    const { mountPlayerCustomizationHarness } = await import(path) as typeof import('./fixtures/player-customization-harness')
    mountPlayerCustomizationHarness({ width, audioLayout: {
      channels: 2, layouts: [{ channels: 2, label: 'Stereo' }, { channels: 6, label: '5.1' }],
    } })
  }, { width, controls, pickers, items: PLAYER_SETTINGS_MENU_ITEMS.map(item => item.id) })
  const player = page.locator('[data-player-customization-harness]')
  await expect(player.locator('.bar')).toBeVisible()
  return player
}

test('every gear setting can be placed independently on the toolbar', async ({ page }) => {
  await page.goto('/settings?section=player')
  await button(page, 'Edit player layout').click()
  const dialog = page.getByRole('dialog', { name: 'Customize player' })
  for (const { id } of PLAYER_SETTINGS_MENU_ITEMS) {
    await expect(dialog.locator(`[data-palette-control="${id === 'playbackSpeed' ? 'speed' : id}"]`)).toHaveCount(1)
  }
  const tile = dialog.locator('[data-palette-control="frameGeneration"]')
  await tile.click()
  await button(dialog, 'Add to center').click()
  await expect(dialog.locator('[data-toolbar-zone="center"] [data-placed-control="frameGeneration"]')).toBeVisible()
  await button(dialog, 'Cancel').click()
  await button(page, 'Edit player layout').click()
  await expect(dialog.locator('[data-placed-control="frameGeneration"]')).toHaveCount(0)
  await tile.click()
  await button(dialog, 'Add to right').click()
  await button(dialog, 'Save').click()
  await page.reload()
  await expect(page.locator('[data-preview-side="right"] [data-preview-control="frameGeneration"]')).toBeVisible()
})

test('all six switches work when the gear and all its items are hidden', async ({ page }) => {
  const player = await mount(page)
  await expect(button(player, 'Settings')).toHaveCount(0)
  for (const id of controls) {
    const toggle = player.locator(`button[data-control-id="${id}"]`)
    await expect(toggle).toBeVisible()
    const before = await toggle.getAttribute('aria-pressed')
    await toggle.click()
    const after = String(before !== 'true')
    await expect(toggle).toHaveAttribute('aria-pressed', after)
    expect(await page.evaluate(key => String(JSON.parse(localStorage.getItem('yt-client:settings')!)[key]), id)).toBe(after)
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', before!)
  }
})

test('unavailable interpolation stays in the saved layout without advertising support on the player', async ({ page }) => {
  const player = await mount(page, 1000, false)
  await expect(button(player, 'Interpolate to 60 fps')).toHaveCount(0)
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('yt-client:settings')!).playerBarLayout.left)).toContain('frameGeneration')
})

for (const width of [390, 1200]) {
  test(`the ${width}px toolbar opens each picker directly without the gear`, async ({ page }) => {
    await page.setViewportSize({ width, height: 880 })
    const player = await mount(page, width)
    const menu = (name: string) => page.getByRole('menu', { name, exact: true })
    for (const name of ['Audio track', 'Audio Channel', 'Sleep timer', 'Subtitles']) {
      const trigger = button(player, name)
      await trigger.press('ArrowDown')
      await expect(menu(name)).toBeVisible()
      await expect(trigger).toHaveAttribute('aria-expanded', 'true')
      await page.keyboard.press('Escape')
      await expect(menu(name)).toHaveCount(0)
      await expect(trigger).toBeFocused()
    }
    await button(player, 'Audio Channel').click()
    await menu('Audio Channel').getByRole('menuitem', { name: '5.1' }).click()
    await expect(button(player, 'Audio Channel')).toHaveAccessibleDescription('5.1')
    await button(player, 'Audio track').click()
    await menu('Audio track').getByRole('menuitem', { name: /Japanese/ }).click()
    await expect(button(player, 'Audio track')).toHaveAccessibleDescription('Japanese')
    await expect(button(player, 'Audio Channel')).toHaveCount(0)
    await button(player, 'Sleep timer').click()
    await menu('Sleep timer').getByText('10 minutes', { exact: true }).click()
    await expect(page.getByRole('menu')).toHaveCount(0)
    await expect(button(player, 'Sleep timer')).toBeFocused()
    expect(await page.evaluate(async () => {
      const path = '/src/player/sleep-timer.ts'
      const { getSleepTimer } = await import(path) as typeof import('../../src/player/sleep-timer')
      const timer = getSleepTimer()
      return typeof timer === 'object' ? timer.minutes : timer
    })).toBe(10)
    await button(player, 'Subtitles').click()
    await menu('Subtitles').getByText('Options', { exact: true }).click()
    await expect(menu('Options')).toBeVisible()
    await menu('Options').getByRole('button', { name: /Back/ }).first().click()
    await expect(menu('Subtitles')).toBeVisible()
    await button(menu('Subtitles'), 'Close subtitles').click()
    await expect(button(player, 'Subtitles')).toBeFocused()
  })
}

test('the editor shortcut is still reachable after moving the last gear item to the bar', async ({ page }) => {
  const player = await mount(page)
  await page.evaluate(async () => {
    const path = '/src/settings.ts'
    const { getSettings, updateSettings } = await import(path) as typeof import('../../src/settings')
    updateSettings({ playerBarLayout: { ...getSettings().playerBarLayout, hidden: [] } })
  })
  const gear = button(player, 'Settings')
  await expect(gear).toBeVisible()
  await gear.click()
  await expect(player.getByRole('menuitem')).toHaveCount(0)
  await button(player, 'Edit player layout').click()
  const dialog = page.getByRole('dialog', { name: 'Customize player' })
  await expect(dialog).toBeVisible()
  await button(dialog, 'Cancel').click()
  await expect(gear).toBeFocused()
})

test('the profile button switches layouts directly even with the gear hidden', async ({ page }) => {
  const player = await mount(page)
  await page.evaluate(async () => {
    const path = '/src/settings.ts'
    const profiles = '/src/player/control-profiles.ts'
    const { getSettings, updateSettings } = await import(path) as typeof import('../../src/settings')
    const { createPlayerProfile } = await import(profiles) as typeof import('../../src/player/control-profiles')
    const layout = getSettings().playerBarLayout
    updateSettings({ playerBarLayout: { ...layout, center: ['profile'] } })
    const profile = createPlayerProfile(getSettings(), 'Cinema')
    profile.playerBarLayout.hidden.push('frameGeneration')
    updateSettings(profile)
  })
  const profile = button(player, 'Player profile')
  await expect(profile).toHaveAccessibleDescription('Cinema')
  await expect(button(player, 'Interpolate to 60 fps')).toHaveCount(0)
  await profile.click()
  await player.getByRole('menuitemcheckbox', { name: 'Default' }).click()
  await expect(profile).toHaveAccessibleDescription('Default')
  await expect(profile).toBeFocused()
  await expect(button(player, 'Interpolate to 60 fps')).toBeVisible()
  await expect(button(player, 'Settings')).toHaveCount(0)
})
