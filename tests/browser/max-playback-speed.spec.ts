import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

test('configures maximum playback speed in Settings, persists across reload, and caps Watch speed controls and shortcuts', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await page.setViewportSize({ width: 1280, height: 900 })

  // 1. Settings search locates the new Maximum playback speed control
  await page.goto('/settings')
  const search = page.getByRole('combobox', { name: 'Search settings', exact: true })
  await expect(search).toBeVisible({ timeout: 30_000 })
  await search.fill('maximum playback speed')
  await page.getByRole('listbox', { name: 'Matching settings' }).getByRole('option', { name: /Maximum playback speed/ }).click()

  const group = page.locator('[data-setting-target="max-playback-speed"]')
  await expect(group).toBeVisible()
  await expect(group.getByRole('button', { name: '3x', exact: true })).toHaveAttribute('aria-pressed', 'true')

  const settingsSlider = page.getByRole('slider', { name: 'Playback speed', exact: true })
  await expect(settingsSlider).toHaveAttribute('max', '3')
  await expect(page.getByRole('button', { name: '3.0', exact: true })).toBeVisible()

  // Pick 3.0x speed, then lower max limit to 2x -> speed and slider clamp to 2.00x and 3.0 chip disappears
  await page.getByRole('button', { name: '3.0', exact: true }).click()
  await expect(page.getByText('3.00x', { exact: true })).toBeVisible()

  await group.getByRole('button', { name: '2x', exact: true }).click()
  await expect(group.getByRole('button', { name: '2x', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(settingsSlider).toHaveAttribute('max', '2')
  await expect(page.getByRole('button', { name: '3.0', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '2.0', exact: true })).toBeVisible()
  await expect(page.getByText('2.00x', { exact: true })).toBeVisible()

  // Persistence across reload and phone-width check without horizontal overflow
  await page.reload()
  await expect(group.getByRole('button', { name: '2x', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(settingsSlider).toHaveAttribute('max', '2')
  await expect(page.getByText('2.00x', { exact: true })).toBeVisible()

  await page.setViewportSize({ width: 390, height: 844 })
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
  expect(overflow).toBe(false)
  await page.setViewportSize({ width: 1280, height: 900 })

  // Lower max speed to 1.5x -> active 2.00x drops to 1.50x and 2.0 chip hides
  await group.getByRole('button', { name: '1.5x', exact: true }).click()
  await expect(page.getByText('1.50x', { exact: true })).toBeVisible()
  await expect(settingsSlider).toHaveAttribute('max', '1.5')
  await expect(page.getByRole('button', { name: '2.0', exact: true })).toHaveCount(0)

  // Reset Settings default speed to 1.0x while keeping max at 2x
  await group.getByRole('button', { name: '2x', exact: true }).click()
  await page.getByRole('button', { name: '1.0', exact: true }).click()
  await expect(page.getByText('1.00x', { exact: true })).toBeVisible()

  // 2. Watch player respects 2x cap in menu chips, slider, and '>' keyboard shortcut
  await page.goto('/watch?v=dockvid0001')
  const video = page.locator('main [data-player-root] video')
  await expect(video).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => video.evaluate(v => (v as HTMLVideoElement).currentTime)).toBeGreaterThan(0)

  const settingsBtn = page.locator('main [data-player-root]').getByRole('button', { name: 'Settings', exact: true })
  await settingsBtn.click()
  await page.getByRole('menuitem', { name: /Playback speed/ }).click()
  const panel = page.getByRole('menu', { name: 'Playback speed', exact: true })
  await expect(panel.getByRole('slider', { name: 'Playback speed', exact: true })).toHaveAttribute('max', '2')
  await expect(panel.getByRole('button', { name: '3.0', exact: true })).toHaveCount(0)
  await panel.getByRole('button', { name: '2.0', exact: true }).click()
  await expect.poll(() => video.evaluate(v => (v as HTMLVideoElement).playbackRate)).toBe(2)

  // Press '>' shortcut while already at 2x -> stays clamped at 2x
  await page.keyboard.press('Escape')
  await page.keyboard.press('Shift+Period')
  await expect(page.locator('[data-bezel="speed"]')).toContainText('2x')
  await expect.poll(() => video.evaluate(v => (v as HTMLVideoElement).playbackRate)).toBe(2)

  // Lowering maxPlaybackRate to 1.5x later clamps existing tab override (2x -> 1.5x) on Watch
  await page.goto('/settings?section=playback')
  await page.locator('[data-setting-target="max-playback-speed"]').getByRole('button', { name: '1.5x', exact: true }).click()
  await page.goto('/watch?v=prevvid0002')
  await expect(video).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => video.evaluate(v => (v as HTMLVideoElement).playbackRate)).toBe(1.5)
})

test('keeps isolated /embed player uncapped at default 3x max speed even when user lowers FTube maxPlaybackRate', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await page.setViewportSize({ width: 1280, height: 720 })

  await page.addInitScript(() => {
    if (window !== top) return
    localStorage.setItem('yt-client:settings', JSON.stringify({ maxPlaybackRate: 1.5, playbackRate: 1.5 }))
  })

  await page.goto('/embed/dockvid0001?autoplay=1&mute=1')
  const root = page.locator('[data-embed-root="true"]')
  await expect(root).toBeVisible({ timeout: 30_000 })
  const video = root.locator('video')
  await expect.poll(() => video.evaluate(v => (v as HTMLVideoElement).currentTime)).toBeGreaterThan(0)

  await root.hover()
  await root.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('menuitem', { name: /Playback speed/ }).click()
  const panel = page.getByRole('menu', { name: 'Playback speed', exact: true })
  await expect(panel.getByRole('slider', { name: 'Playback speed', exact: true })).toHaveAttribute('max', '3')
  await expect(panel.getByRole('button', { name: '3.0', exact: true })).toBeVisible()
  await panel.getByRole('button', { name: '3.0', exact: true }).click()
  await expect.poll(() => video.evaluate(v => (v as HTMLVideoElement).playbackRate)).toBe(3)
})
