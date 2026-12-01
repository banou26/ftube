import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

test('opens Stats for nerds from the player right-click menu, copies debug info, and closes cleanly (APP-1170)', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await page.addInitScript(() => {
    const copied: string[] = []
    Object.assign(window, { __copiedStats: copied })
    Object.defineProperty(Navigator.prototype, 'clipboard', {
      configurable: true,
      get: () => ({
        writeText: async (text: string) => {
          copied.push(text)
        },
      }),
    })
  })
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/watch?v=dockvid0001')

  const player = page.locator('main [data-player-root]')
  const video = player.locator('video')
  await expect(video).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).currentTime)).toBeGreaterThan(0)

  await video.evaluate(el => (el as HTMLVideoElement).pause())
  const box = (await player.boundingBox())!
  await page.mouse.click(Math.round(box.x + box.width * 0.4), Math.round(box.y + box.height * 0.4), { button: 'right' })

  const menu = page.getByRole('menu', { name: 'Player menu' })
  await expect(menu).toBeVisible()
  const statsMenuItem = menu.getByRole('menuitem', { name: 'Stats for nerds', exact: true })
  await expect(statsMenuItem).toBeVisible()
  await statsMenuItem.click()
  await expect(menu).toHaveCount(0)

  const overlay = player.getByRole('region', { name: 'Stats for nerds', exact: true })
  await expect(overlay).toBeVisible()
  await expect(overlay).toContainText('Video ID')
  await expect(overlay).toContainText('dockvid0001')
  await expect(overlay).toContainText('Viewport / Frames')
  await expect(overlay).toContainText('Buffer Health')
  await expect(overlay).toContainText('Playback Speed')

  // Clicking the overlay does not start paused playback and containment styles apply
  await overlay.click({ position: { x: 12, y: 12 } })
  expect(await video.evaluate(el => (el as HTMLVideoElement).paused)).toBe(true)
  const overlayStyles = await overlay.evaluate((el) => {
    const cs = getComputedStyle(el)
    return { overflowY: cs.overflowY, maxHeight: cs.maxHeight }
  })
  expect(overlayStyles.overflowY).toBe('auto')
  expect(overlayStyles.maxHeight).not.toBe('none')

  const copyBtn = overlay.getByRole('button', { name: 'Copy debug info', exact: true })
  await expect(copyBtn).toHaveAttribute('title', 'Copy debug info')
  await copyBtn.click()
  await expect(page.getByText('Debug info copied to clipboard', { exact: true })).toBeVisible()
  const copied = await page.evaluate(() => (window as unknown as { __copiedStats: string[] }).__copiedStats)
  expect(copied).toHaveLength(1)
  expect(copied[0]).toContain('Video ID: dockvid0001')
  expect(copied[0]).toContain('Buffer Health:')

  const closeBtn = overlay.getByRole('button', { name: 'Close stats for nerds', exact: true })
  await expect(closeBtn).toHaveAttribute('title', 'Close stats for nerds')
  await closeBtn.click()
  await expect(overlay).toHaveCount(0)

  // Reopen Stats for nerds and verify right-clicking inside it lets the browser handle text selection instead of reopening Player menu
  await page.mouse.click(Math.round(box.x + box.width * 0.4), Math.round(box.y + box.height * 0.4), { button: 'right' })
  await expect(menu).toBeVisible()
  await menu.getByRole('menuitem', { name: 'Stats for nerds', exact: true }).click()
  await expect(overlay).toBeVisible()

  await overlay.evaluate((el) => {
    const win = window as unknown as { __statsContextResult?: { defaultPrevented: boolean } }
    win.__statsContextResult = undefined
    el.addEventListener('contextmenu', (e) => {
      win.__statsContextResult = { defaultPrevented: e.defaultPrevented }
    }, { once: true })
  })
  await overlay.click({ button: 'right', position: { x: 12, y: 12 } })
  const rightClickResult = await page.evaluate(() => (window as unknown as { __statsContextResult?: { defaultPrevented: boolean } }).__statsContextResult)
  expect(rightClickResult).toEqual({ defaultPrevented: false })
  await expect(menu).toHaveCount(0)
})
