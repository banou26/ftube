import type { Page } from '@playwright/test'

import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

const video = (page: Page) => page.locator('[data-player-root] video')
const speed = (page: Page) => video(page).evaluate(element => (element as HTMLVideoElement).playbackRate)
const plays = (page: Page) =>
  expect.poll(() => video(page).evaluate(element => (element as HTMLVideoElement).currentTime), { timeout: 60_000 }).toBeGreaterThan(0)

const open = async (page: Page, id: string) => {
  await page.goto(`/watch?v=${id}`)
  await plays(page)
}

const faster = async (page: Page, to: number) => {
  await video(page).hover()
  await page.keyboard.press('>')
  await expect.poll(() => speed(page)).toBe(to)
}

test('each channel keeps the speed picked for it, once that is on in the settings (APP-2014)', async ({ page }) => {
  test.setTimeout(180_000)
  await hideFknNotice(page)
  await installMockPlayback(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/settings')
  const search = page.getByRole('combobox', { name: 'Search settings', exact: true })
  await search.fill('speed for each channel')
  await page.getByRole('listbox', { name: 'Matching settings' }).getByRole('option', { name: /Remember speed for each channel/ }).click()
  await page.getByRole('checkbox', { name: 'Remember speed for each channel' }).check()

  await open(page, 'dockvid0001')
  await faster(page, 1.25)
  // from one page to the next without a reload
  const beside = (title: string) => page.locator('main aside').getByRole('link', { name: title }).first()
  await beside('Second Preview Video').click()
  await expect(page).toHaveURL(/v=prevvid0002/)
  await plays(page)
  await expect.poll(() => speed(page)).toBe(1)
  await faster(page, 1.25)
  await faster(page, 1.5)
  await beside('First Search Video').click()
  await expect(page).toHaveURL(/v=dockvid0001/)
  await plays(page)
  await expect.poll(() => speed(page)).toBe(1.25)
  await page.reload()
  await plays(page)
  await expect.poll(() => speed(page)).toBe(1.25)
})
