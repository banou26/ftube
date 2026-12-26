import type { Page } from '@playwright/test'

import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

test.beforeEach(async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
})

/** The entry in a phone's Share menu, once Chrome has read it without a complaint. */
const shareTarget = async (page: Page) => {
  const cdp = await page.context().newCDPSession(page)
  const { data, manifest, errors } = await cdp.send('Page.getAppManifest')
  expect(errors).toEqual([])
  expect(manifest.shareTarget?.method).toMatch(/get$/i)
  // Chrome 149 gives the names under the wrong fields here (the one for `url` as `title`), so they come from the file
  const { params } = (JSON.parse(data!) as { share_target: { params: { text: string, url: string } } }).share_target
  return { action: manifest.shareTarget!.action, params }
}

test('a link that another app shares opens its video, and Back does not lead to the share (APP-2280)', async ({ page }) => {
  await page.goto('/privacy')
  const { action, params } = await shareTarget(page)
  await page.goto(`${action}?${new URLSearchParams({ [params.text]: 'Watch this: https://youtu.be/dockvid0001?si=who&t=30.' })}`)
  await expect(page).toHaveURL(/\/watch\?v=dockvid0001&t=30$/)
  await expect(page.locator('main h1')).toHaveText('First Search Video', { timeout: 60_000 })
  await page.goBack()
  await expect(page).toHaveURL(/\/privacy$/)
})

test('a youtu.be link opens its video here once its site is changed for this one, and an address without a video leads on (APP-2467)', async ({ page }) => {
  await page.goto('/dockvid0001?si=who&t=30')
  await expect(page).toHaveURL(/\/watch\?v=dockvid0001&t=30$/)
  await page.goto('/watch?list=PLsprights')
  await expect(page).toHaveURL(/\/playlist\?list=PLsprights$/)
  await page.goto('/watch')
  await expect(page).toHaveURL(/:\d+\/$/)
})

test('a share without a link to YouTube opens Home (APP-2280)', async ({ page }) => {
  await page.goto('/share?text=cats+https%3A%2F%2Fexample.com%2F')
  await expect(page).toHaveURL(/:\d+\/$/)
  await expect(page.getByRole('navigation', { name: 'Guide' }).getByRole('link', { name: 'Home', exact: true })).toHaveAttribute('aria-current', 'page')
})

test('a clip made on YouTube plays its part of the video, and Back does not lead to it (APP-2286)', async ({ page }) => {
  await page.goto('/privacy')
  await page.goto(`/share?${new URLSearchParams({ text: 'https://youtube.com/clip/UgkxClip?si=who' })}`)
  await expect(page).toHaveURL(/\/watch\?v=dockvid0001&start=10&end=20$/)
  await expect(page.locator('main h1')).toHaveText('First Search Video', { timeout: 60_000 })
  await page.goBack()
  await expect(page).toHaveURL(/\/privacy$/)
})

test('a clip made on YouTube says its title and who made it beside its seconds', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 })
  await page.goto('/clip/UgkxClip')
  const bar = page.getByRole('region', { name: 'Clip playback' })
  const title = bar.getByText('The one part of it that everybody comes back to', { exact: true })
  const maker = bar.getByText('Clip: 0:10 - 0:20 by A viewer', { exact: true })
  await expect(title).toBeVisible({ timeout: 60_000 })
  await expect(maker).toBeVisible()
  // the title gives way, and neither the seconds nor the button do
  expect(await title.evaluate(line => line.scrollWidth > line.clientWidth)).toBe(true)
  expect(await maker.evaluate(line => line.scrollWidth > line.clientWidth)).toBe(false)
  expect(await bar.evaluate(box => box.getBoundingClientRect().right)).toBeLessThanOrEqual(320)
  await page.reload()
  await expect(title).toBeVisible({ timeout: 60_000 })
  await bar.getByRole('button', { name: 'Watch full video' }).click()
  await expect(bar).toHaveCount(0)
  await expect(page).toHaveURL(/\/watch\?v=dockvid0001$/)
})

test('a clip that is gone is a page that is not there (APP-2286)', async ({ page }) => {
  await page.goto('/clip/UgkxGone')
  await expect(page.getByText("This page isn't available")).toBeVisible({ timeout: 60_000 })
  await expect(page).toHaveURL(/\/clip\/UgkxGone$/)
})

test('an icon of one\'s own leaves the entry in the Share menu as it is (APP-2280)', async ({ page }) => {
  await page.goto('/privacy')
  const before = await shareTarget(page)
  await page.evaluate(() => localStorage.setItem('yt-client:settings', JSON.stringify({ appIcon: 'theme', appIconChosen: true })))
  await page.reload()
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', /^blob:/)
  expect(await shareTarget(page)).toEqual(before)
})
