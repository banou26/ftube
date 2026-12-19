import type { Locator, Page } from '@playwright/test'

import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

const MIN_RATE = 0.25

const sliderX = async (slider: Locator, target: number, max: number) => {
  const box = await slider.boundingBox()
  if (!box) throw new Error('Speed slider has no bounding box')
  const ratio = (target - MIN_RATE) / (max - MIN_RATE)
  return {
    x: box.x + 8 + ratio * (box.width - 16),
    y: box.y + box.height / 2,
    box,
  }
}

const dragTo = async (page: Page, slider: Locator, fromRate: number, toRate: number, max: number) => {
  const start = await sliderX(slider, fromRate, max)
  const end = await sliderX(slider, toRate, max)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(end.x, end.y, { steps: 6 })
  await page.mouse.up()
}

test('shows integer markers aligned to maxPlaybackRate and auto-snaps pointer drags while keeping keyboard and +/- fine stepping', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await page.setViewportSize({ width: 1280, height: 900 })

  await page.goto('/watch?v=dockvid0001')
  const video = page.locator('main [data-player-root] video')
  await expect(video).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => video.evaluate(v => (v as HTMLVideoElement).currentTime)).toBeGreaterThan(0)

  const settingsBtn = page.locator('main [data-player-root]').getByRole('button', { name: 'Settings', exact: true })
  await settingsBtn.click()
  await page.getByRole('menuitem', { name: /Playback speed/ }).click()

  const panel = page.getByRole('menu', { name: 'Playback speed', exact: true })
  const slider = panel.getByRole('slider', { name: 'Playback speed', exact: true })
  await expect(slider).toBeVisible()

  const marks = panel.locator('[data-speed-mark]')
  await expect(marks).toHaveCount(3)
  expect(await marks.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-speed-mark')))).toEqual(['1', '2', '3'])
  await expect(panel.locator('.slider-marks')).toHaveAttribute('aria-hidden', 'true')

  const box = await slider.boundingBox()
  if (!box) throw new Error('Speed slider has no bounding box')
  const markCenters = await marks.evaluateAll(nodes => nodes.map(node => {
    const rect = node.getBoundingClientRect()
    return rect.left + rect.width / 2
  }))
  expect(markCenters[0]!).toBeGreaterThan(box.x + 8)
  expect(markCenters[0]!).toBeLessThan(markCenters[1]!)
  expect(markCenters[1]!).toBeLessThan(markCenters[2]!)
  expect(markCenters[2]!).toBeLessThanOrEqual(box.x + box.width - 7)
  const expectedOne = box.x + 8 + ((1 - MIN_RATE) / (3 - MIN_RATE)) * (box.width - 16)
  const expectedTwo = box.x + 8 + ((2 - MIN_RATE) / (3 - MIN_RATE)) * (box.width - 16)
  const expectedThree = box.x + 8 + ((3 - MIN_RATE) / (3 - MIN_RATE)) * (box.width - 16)
  expect(Math.abs(markCenters[0]! - expectedOne)).toBeLessThan(1.5)
  expect(Math.abs(markCenters[1]! - expectedTwo)).toBeLessThan(1.5)
  expect(Math.abs(markCenters[2]! - expectedThree)).toBeLessThan(1.5)

  // Click at 0.95 -> snaps to 1.00x
  const pos095 = await sliderX(slider, 0.95, 3)
  await page.mouse.click(pos095.x, pos095.y)
  await expect(slider).toHaveValue('1')
  await expect(panel.getByText('1.00x', { exact: true })).toBeVisible()
  await expect.poll(() => video.evaluate(v => (v as HTMLVideoElement).playbackRate)).toBe(1)

  // Drag from 0.50 to 1.05 -> snaps to 1.00x
  await dragTo(page, slider, 0.5, 1.05, 3)
  await expect(slider).toHaveValue('1')
  await expect(panel.getByText('1.00x', { exact: true })).toBeVisible()

  // Drag from 0.50 to 1.10 -> releases cleanly to 1.10x
  await dragTo(page, slider, 0.5, 1.1, 3)
  await expect(slider).toHaveValue('1.1')
  await expect(panel.getByText('1.10x', { exact: true })).toBeVisible()
  await expect.poll(() => video.evaluate(v => (v as HTMLVideoElement).playbackRate)).toBe(1.1)

  // Click at 1.95 -> snaps to 2.00x and fills marks 1 and 2 only
  const pos195 = await sliderX(slider, 1.95, 3)
  await page.mouse.click(pos195.x, pos195.y)
  await expect(slider).toHaveValue('2')
  await expect(panel.getByText('2.00x', { exact: true })).toBeVisible()
  await expect(panel.locator('[data-speed-mark="1"]')).toHaveClass(/\bfilled\b/)
  await expect(panel.locator('[data-speed-mark="2"]')).toHaveClass(/\bfilled\b/)
  await expect(panel.locator('[data-speed-mark="3"]')).not.toHaveClass(/\bfilled\b/)

  // Drag from 1.50 to 2.05 -> stays snapped at 2.00x
  await dragTo(page, slider, 1.5, 2.05, 3)
  await expect(slider).toHaveValue('2')
  await expect(panel.getByText('2.00x', { exact: true })).toBeVisible()

  // Click at 2.95 -> snaps to 3.00x
  const pos295 = await sliderX(slider, 2.95, 3)
  await page.mouse.click(pos295.x, pos295.y)
  await expect(slider).toHaveValue('3')
  await expect(panel.getByText('3.00x', { exact: true })).toBeVisible()
  await expect(panel.locator('[data-speed-mark="3"]')).toHaveClass(/\bfilled\b/)

  // Keyboard fine stepping is never trapped by snap
  await dragTo(page, slider, 1.5, 2, 3)
  await expect(slider).toHaveValue('2')
  await slider.focus()
  await page.keyboard.press('ArrowUp')
  await expect(slider).toHaveValue('2.05')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect(slider).toHaveValue('1.95')

  // - / + buttons step finely past integers
  await panel.getByRole('button', { name: '1.0', exact: true }).click()
  await expect(slider).toHaveValue('1')
  await panel.getByRole('button', { name: 'Increase playback speed 0.05', exact: true }).click()
  await expect(slider).toHaveValue('1.05')
  await panel.getByRole('button', { name: '1.0', exact: true }).click()
  await panel.getByRole('button', { name: 'Decrease playback speed 0.05', exact: true }).click()
  await expect(slider).toHaveValue('0.95')

  const overflow = await panel.evaluate(el => el.scrollWidth > el.clientWidth + 1)
  expect(overflow).toBe(false)
})

test('updates integer markers when maxPlaybackRate changes in Settings', async ({ page }) => {
  await hideFknNotice(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/settings?section=playback')
  await page.locator('[data-setting-group="speed"] summary').click()

  const marks = page.locator('[data-speed-mark]')
  const maxSelect = page.locator('[data-setting-target="max-playback-speed"]')
  await expect(maxSelect).toHaveValue('3')
  expect(await marks.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-speed-mark')))).toEqual(['1', '2', '3'])

  await maxSelect.selectOption('2')
  await expect(marks).toHaveCount(2)
  expect(await marks.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-speed-mark')))).toEqual(['1', '2'])

  await maxSelect.selectOption('1.5')
  await expect(marks).toHaveCount(1)
  expect(await marks.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-speed-mark')))).toEqual(['1'])
})
