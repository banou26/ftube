import { expect, test } from './test'

test.use({ viewport: { width: 1280, height: 800 } })

const HARNESS = '/tests/browser/fixtures/fullscreen-view-harness.tsx'

test('toggles fullscreen action buttons setting in Player customization with persistence and reset', async ({ page }) => {
  await page.goto('/settings?section=customization&tab=player')
  const section = page.getByRole('region', { name: 'Player customization' })
  await expect(section).toBeVisible({ timeout: 30_000 })

  const toggle = section.getByRole('checkbox', { name: 'Show fullscreen action buttons', exact: true })
  await expect(toggle).toBeChecked()

  await toggle.uncheck()
  await expect(toggle).not.toBeChecked()

  await page.reload()
  const reloadedToggle = page.getByRole('region', { name: 'Player customization' })
    .getByRole('checkbox', { name: 'Show fullscreen action buttons', exact: true })
  await expect(reloadedToggle).not.toBeChecked()

  const storedOff = await page.evaluate(() => JSON.parse(localStorage.getItem('yt-client:settings') ?? '{}').showFullscreenActions)
  expect(storedOff).toBe(false)

  await page.getByRole('region', { name: 'Player customization' }).getByRole('button', { name: 'Reset player settings' }).click()
  await expect(reloadedToggle).toBeChecked()

  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(reloadedToggle).not.toBeChecked()
})

test('hides .fs-actions pill in FullscreenView when disabled while keeping title and More videos', async ({ page }) => {
  await page.goto('/privacy')
  await page.evaluate(async (path) => {
    const mod = await import(path) as { mountFullscreenViewHarness: () => void }
    mod.mountFullscreenViewHarness()
  }, HARNESS)

  const player = page.locator('[data-fullscreen-view-harness]')
  await expect(player.locator('.fs-top')).toContainText('Fullscreen Harness Video Title')
  await expect(player.getByRole('button', { name: 'More videos' })).toBeVisible()

  // Enabled by default: Like, Dislike, Comments, Share, and Save buttons are rendered in .fs-actions
  await expect(player.locator('.fs-actions')).toBeVisible()
  for (const label of ['Like', 'Dislike', 'Comments', 'Share', 'Save']) {
    await expect(player.locator('.fs-actions').getByRole('button', { name: label, exact: true })).toBeVisible()
  }

  // Turning showFullscreenActions off hides .fs-actions immediately while keeping title and More videos
  await page.evaluate(async (path) => {
    const mod = await import(path) as { setShowFullscreenActions: (enabled: boolean) => void }
    mod.setShowFullscreenActions(false)
  }, HARNESS)

  await expect(player.locator('.fs-actions')).toHaveCount(0)
  await expect(player.locator('.fs-top')).toContainText('Fullscreen Harness Video Title')
  await expect(player.getByRole('button', { name: 'More videos' })).toBeVisible()

  // Turning showFullscreenActions back on restores .fs-actions
  await page.evaluate(async (path) => {
    const mod = await import(path) as { setShowFullscreenActions: (enabled: boolean) => void }
    mod.setShowFullscreenActions(true)
  }, HARNESS)

  await expect(player.locator('.fs-actions')).toBeVisible()
  await expect(player.locator('.fs-actions').getByRole('button', { name: 'Share' })).toBeVisible()
})

test('shows .fs-actions and CommentsPanel in fullscreen theater mode when enabled without fullscreen-only overlays', async ({ page }) => {
  await page.goto('/privacy')
  await page.evaluate(async (path) => {
    const mod = await import(path) as { mountFullscreenTheaterHarness: (enabled?: boolean) => void }
    mod.mountFullscreenTheaterHarness(true)
  }, HARNESS)

  const player = page.locator('[data-fullscreen-theater-harness]')
  await expect(player.locator('.fs-actions')).toBeVisible()
  for (const label of ['Like', 'Dislike', 'Comments', 'Share', 'Save']) {
    await expect(player.locator('.fs-actions').getByRole('button', { name: label, exact: true })).toBeVisible()
  }
  await expect(player.locator('.fs-top')).toHaveCount(0)
  await expect(player.getByRole('button', { name: 'More videos' })).toHaveCount(0)

  // Clicking Comments opens and closes CommentsPanel inside .side-panel
  const commentsButton = player.locator('.fs-actions').getByRole('button', { name: 'Comments', exact: true })
  await commentsButton.click()
  const commentsPanel = player.getByRole('complementary', { name: 'Comments', exact: true })
  await expect(commentsPanel).toBeVisible()
  await expect(commentsButton).toHaveAttribute('aria-pressed', 'true')

  // Wheel events over the surface stay unhandled so the watch page still scrolls in fullscreen theater
  const wheelPrevented = await player.locator('[data-player-surface]').evaluate((surface) => {
    const rect = surface.getBoundingClientRect()
    const event = new WheelEvent('wheel', {
      deltaY: 120,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
      bubbles: true,
      cancelable: true,
    })
    surface.dispatchEvent(event)
    return event.defaultPrevented
  })
  expect(wheelPrevented).toBe(false)

  await commentsButton.click()
  await expect(commentsPanel).toHaveCount(0)
  await expect(commentsButton).toHaveAttribute('aria-pressed', 'false')

  // Reopen Comments, then verify disabling showFullscreenActions hides both .fs-actions and the open panel
  await commentsButton.click()
  await expect(commentsPanel).toBeVisible()

  await page.evaluate(async (path) => {
    const mod = await import(path) as { setShowFullscreenActions: (enabled: boolean) => void }
    mod.setShowFullscreenActions(false)
  }, HARNESS)
  await expect(player.locator('.fs-actions')).toHaveCount(0)
  await expect(commentsPanel).toHaveCount(0)

  // Re-enable setting, reopen Comments, and verify leaving fullscreen theater also removes pill and panel
  await page.evaluate(async (path) => {
    const mod = await import(path) as { setShowFullscreenActions: (enabled: boolean) => void }
    mod.setShowFullscreenActions(true)
  }, HARNESS)
  await expect(player.locator('.fs-actions')).toBeVisible()
  await player.locator('.fs-actions').getByRole('button', { name: 'Comments', exact: true }).click()
  await expect(commentsPanel).toBeVisible()

  await page.evaluate(async (path) => {
    const mod = await import(path) as { setFullscreenTheater: (enabled: boolean) => void }
    mod.setFullscreenTheater(false)
  }, HARNESS)
  await expect(player.locator('.fs-actions')).toHaveCount(0)
  await expect(commentsPanel).toHaveCount(0)
})
