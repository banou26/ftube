import type { Page } from '@playwright/test'

import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

const openSettings = async (page: Page) => {
  await page.locator('[data-player-root]').hover()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  return page.getByRole('menu', { name: 'Player settings' }).getByRole('menuitem', { name: /^Playback speed/ })
}

test('the speed slider sets 1.1x, which the video and the Settings row follow', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await page.goto('/watch?v=dockvid0001')
  const video = page.locator('video')
  await expect.poll(() => video.evaluate(element => (element as HTMLVideoElement).currentTime), { timeout: 30_000 }).toBeGreaterThan(0)
  const rate = () => video.evaluate(element => (element as HTMLVideoElement).playbackRate)
  const row = await openSettings(page)
  await expect(row).toHaveText('Playback speedNormal')
  await row.click()

  const panel = page.getByRole('menu', { name: 'Playback speed' })
  const slider = page.getByRole('slider', { name: 'Playback speed', exact: true })
  await expect(panel.getByText('1.00x', { exact: true })).toBeVisible()
  await expect(slider).toHaveValue('1')
  await slider.focus()
  // the slider's value once a press's own render has run, which is before the video's ratechange and the next frame
  await slider.evaluate((element) => {
    element.addEventListener('input', () => {
      const input = element as HTMLInputElement
      input.dataset.rendered = `${input.dataset.rendered ?? ''} ${input.value}`.trim()
    })
  })
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await expect(slider).toHaveAttribute('data-rendered', '1.05 1.1')
  await expect(panel.getByText('1.10x', { exact: true })).toBeVisible()
  await expect.poll(rate).toBe(1.1)

  // as on youtube.com, the left arrow goes back to the settings rather than stepping down, and the row reads 1.1
  await page.keyboard.press('ArrowLeft')
  await expect(panel).toBeHidden()
  await expect(row).toHaveText('Playback speed1.1')
  expect(await rate()).toBe(1.1)

  // > is 0.25 faster than the speed, not the next chip
  await page.keyboard.press('Escape')
  await page.keyboard.press('Shift+Period')
  await expect.poll(rate).toBe(1.35)
  await expect(page.locator('[data-bezel="speed"]')).toContainText('1.35x')

  await (await openSettings(page)).click()
  await expect(panel.getByText('1.35x', { exact: true })).toBeVisible()
  const overflow = await panel.evaluate((element) => element.scrollWidth > element.clientWidth + 1)
  expect(overflow).toBe(false)
  await panel.getByRole('button', { name: '2.0', exact: true }).click()
  await expect.poll(rate).toBe(2)
  const increase = panel.getByRole('button', { name: 'Increase playback speed 0.05', exact: true })
  await increase.click()
  await expect(panel.getByText('2.05x', { exact: true })).toBeVisible()
  await expect.poll(rate).toBe(2.05)
  await panel.getByRole('button', { name: '3.0', exact: true }).click()
  await expect.poll(rate).toBe(3)
  await increase.click()
  await expect(panel.getByText('3.00x', { exact: true })).toBeVisible()
  await panel.getByRole('button', { name: 'Decrease playback speed 0.05', exact: true }).click()
  await expect.poll(rate).toBe(2.95)
  await panel.getByRole('button', { name: '1.0', exact: true }).click()
  await expect.poll(rate).toBe(1)
  await panel.getByRole('button', { name: 'Back to previous menu', exact: true }).click()
  await expect(row).toHaveText('Playback speedNormal')
})
