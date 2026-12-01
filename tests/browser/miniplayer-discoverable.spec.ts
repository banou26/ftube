import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

test('exposes an accessible in-page Miniplayer control distinct from Picture in picture at desktop width (APP-1075)', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/watch?v=dockvid0001')

  const player = page.locator('main [data-player-root]')
  await expect(player.locator('video')).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => player.locator('video').evaluate(el => (el as HTMLVideoElement).currentTime)).toBeGreaterThan(0)

  await player.hover()
  const miniBtn = player.locator('[data-control-id="miniplayer"]')
  const pipBtn = player.locator('[data-control-id="pip"]')
  await expect(miniBtn).toBeVisible()
  await expect(pipBtn).toBeVisible()
  await expect(miniBtn).toHaveAttribute('aria-label', 'Miniplayer')
  await expect(miniBtn).toHaveAttribute('aria-keyshortcuts', 'i')
  await expect(miniBtn).toHaveAttribute('title', 'In-page miniplayer (i)')
  await expect(pipBtn).toHaveAttribute('aria-label', 'Picture in picture')
  await expect(pipBtn).toHaveAttribute('title', 'Browser picture in picture')

  await miniBtn.click()
  const dock = page.getByRole('complementary', { name: 'Miniplayer', exact: true })
  await expect(dock).toBeVisible({ timeout: 15_000 })

  await dock.hover()
  await dock.getByRole('button', { name: 'Expand', exact: true }).click()
  await expect(dock).toHaveCount(0)
  await expect(page).toHaveURL(/\/watch\?v=dockvid0001/)
})

test.describe('touch phone width', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })

  test('enters and leaves the in-page miniplayer dock via the visible toolbar button at touch width (APP-1075)', async ({ page }) => {
    await hideFknNotice(page)
    await installMockPlayback(page)
    await page.goto('/watch?v=dockvid0001')

    const player = page.locator('main [data-player-root]')
    const video = player.locator('video')
    await expect(video).toBeVisible({ timeout: 30_000 })
    await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).currentTime)).toBeGreaterThan(0)

    const miniBtn = player.locator('[data-control-id="miniplayer"]')
    const pipBtn = player.locator('[data-control-id="pip"]')
    await expect(miniBtn).toBeVisible()
    await expect(pipBtn).toBeVisible()
    await expect(miniBtn).toHaveAttribute('title', 'In-page miniplayer (i)')
    await expect(pipBtn).toHaveAttribute('title', 'Browser picture in picture')

    await miniBtn.tap()
    const dock = page.getByRole('complementary', { name: 'Miniplayer', exact: true })
    await expect(dock).toBeVisible({ timeout: 15_000 })

    // Verify leaving via Close miniplayer cleanly closes the dock at phone width
    await dock.locator('video').tap()
    await dock.getByRole('button', { name: 'Close miniplayer', exact: true }).tap()
    await expect(dock).toHaveCount(0)
  })
})
