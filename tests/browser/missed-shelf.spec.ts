import type { Page } from '@playwright/test'
import { expect, test } from './test'

const mount = async (page: Page, mode: Parameters<typeof import('./fixtures/missed-shelf-harness').mountMissedShelf>[0]) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.addInitScript(() => localStorage.setItem('yt-client:settings', JSON.stringify({ deArrow: false, hoverPreview: false })))
  await page.goto('/privacy')
  await page.evaluate(async ({ path, mode }) => {
    const mod = await import(path) as typeof import('./fixtures/missed-shelf-harness')
    mod.mountMissedShelf(mode)
  }, { mode, path: '/tests/browser/fixtures/missed-shelf-harness.tsx' })
  const host = page.locator('[data-missed-test]')
  await expect(host.getByText('Ordinary recommendation', { exact: true })).toBeVisible()
  return host
}

test('uses a single subscription page, pages horizontally, and dismisses Home and channel separately', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 760 })
  const host = await mount(page, 'normal')
  const home = host.locator('[data-missed-shelf="home"]')
  await expect(home).toBeVisible()
  await expect(home.locator('.missed-video')).toHaveCount(9)
  await expect(home).not.toContainText('Already watched')
  await expect(home).not.toContainText('Ordinary recommendation')
  const original = (await host.getByText('Ordinary recommendation', { exact: true }).boundingBox())!
  const shelf = (await home.boundingBox())!
  expect(shelf.y + shelf.height).toBeLessThanOrEqual(original.y)
  await home.getByRole('button', { name: 'More missed items' }).press('Enter')
  await expect.poll(() => home.locator('.track').evaluate(el => el.scrollLeft)).toBeGreaterThan(0)
  const dismiss = home.getByRole('button', { name: /Dismiss/ })
  await dismiss.focus()
  await expect.poll(() => dismiss.evaluate(button => {
    const rect = button.getBoundingClientRect()
    return button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
  })).toBe(true)
  await dismiss.click()
  await expect(home).toHaveCount(0)
  await host.dispatchEvent('channel')
  const row = host.locator('[data-missed-shelf="channel"]')
  const popular = host.getByRole('region', { name: 'Popular videos' })
  await expect(row).toContainText('A new update')
  await expect(row).toContainText('Recent upload 0')
  await expect(row).not.toContainText('Before last visit')
  await expect(popular).toContainText('Before last visit')
  await expect(popular).not.toContainText('Recent upload 0')
  expect((await row.boundingBox())!.y).toBeLessThan((await popular.boundingBox())!.y)
  await row.getByRole('button', { name: /Dismiss/ }).press('Enter')
  await expect(row).toHaveCount(0)
  await expect(popular).toContainText('Recent upload 0')
  const calls = (await host.getAttribute('data-calls'))!.split(',')
  expect(calls.filter(name => name === 'SubscriptionsFeed')).toHaveLength(1)
  expect(calls.filter(name => name === 'HistoryPause')).toHaveLength(1)
})

for (const mode of ['guest', 'empty', 'paused'] as const) {
  test(`keeps the ordinary grid without an empty shelf for ${mode}`, async ({ page }) => {
    const host = await mount(page, mode)
    if (mode === 'paused') await expect(host).toHaveAttribute('data-calls', /HistoryPause/)
    if (mode === 'empty') await expect(host).toHaveAttribute('data-calls', /SubscriptionsFeed/)
    if (mode === 'guest') await expect(host).not.toHaveAttribute('data-calls', /SubscriptionsFeed/)
    if (mode !== 'paused') await expect(host).not.toHaveAttribute('data-calls', /HistoryPause/)
    await expect(host.locator('[data-missed-shelf]')).toHaveCount(0)
  })
}

test.describe('phone catch-up row', () => {
  test.use({ viewport: { width: 320, height: 720 }, hasTouch: true })

  test('changing accounts drops a delayed page and keeps the new shelf within the viewport', async ({ page }) => {
    const host = await mount(page, 'slow')
    await expect(host).toHaveAttribute('data-calls', /SubscriptionsFeed/)
    await host.dispatchEvent('switch')
    const shelf = host.locator('[data-missed-shelf="home"]')
    await expect(shelf).toContainText('Other account')
    await host.dispatchEvent('release')
    await expect(shelf.locator('.missed-video')).toHaveCount(1)
    expect(await shelf.evaluate(el => el.getBoundingClientRect().right <= window.innerWidth)).toBe(true)
    await shelf.getByRole('button', { name: /Dismiss/ }).tap()
    await expect(shelf).toHaveCount(0)
  })
})
