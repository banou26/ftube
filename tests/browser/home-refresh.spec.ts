import type { Page } from '@playwright/test'

import { expect, hideFknNotice, test } from './test'

const HARNESS = '/tests/browser/fixtures/home-harness.tsx'

const mountRefreshable = async (page: Page, resetSeen = false) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await hideFknNotice(page)
  await page.goto('/privacy')
  await expect(page.getByRole('heading', { name: 'Privacy', level: 1 })).toBeVisible({ timeout: 30_000 })
  const root = page.locator('[data-refreshable-home-harness="true"]')
  await expect(async () => {
    if (await root.count() === 0) {
      await page.evaluate(async ({ path, reset }) => {
        const harness = await import(path) as { mountRefreshableHome: (r?: boolean) => void }
        harness.mountRefreshableHome(reset)
      }, { path: HARNESS, reset: resetSeen })
    }
    await expect(root.locator('main a[href^="/watch?v="]').first()).toBeVisible({ timeout: 10_000 })
  }).toPass({ timeout: 90_000 })
  return root
}

const firstVideoIds = (page: Page) =>
  page.locator('main a[href^="/watch?v="]').evaluateAll(anchors =>
    [...new Set(anchors.map(anchor => new URL(anchor.getAttribute('href')!, 'http://localhost').searchParams.get('v')))],
  )

const topVideoIds = async (page: Page) => (await firstVideoIds(page)).slice(0, 12)

test('clicking logo, Guide Home, active All chip, and reloading advance to fresh homepage videos', async ({ page }) => {
  test.setTimeout(180_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  const root = await mountRefreshable(page, true)

  await expect.poll(() => topVideoIds(page)).toEqual(Array.from({ length: 12 }, (_, i) => `v${i + 1}`))
  await expect(root.locator('.rail .chip')).toHaveText(['All', 'Music'])

  await root.getByRole('link', { name: 'FTube home' }).click()
  await expect.poll(() => topVideoIds(page)).toEqual(Array.from({ length: 12 }, (_, i) => `v${i + 13}`))
  await expect(root.locator('.rail .chip')).toHaveText(['All', 'Music'])

  await root.locator('nav[aria-label="Guide"]').getByRole('link', { name: 'Home', exact: true }).click()
  await expect.poll(() => topVideoIds(page)).toEqual(Array.from({ length: 12 }, (_, i) => `v${i + 25}`))
  await expect(root.locator('.rail .chip')).toHaveText(['All', 'Music'])

  // Once all continuations are exhausted, clicking active All still rotates away from the previous batch.
  await root.getByRole('button', { name: 'All', exact: true }).click()
  await expect.poll(async () => {
    const ids = await topVideoIds(page)
    return ids.length > 0 && ids[0] !== 'v25'
  }).toBe(true)

  // Reloading/re-entering on the same origin preserves sessionStorage seen IDs and serves a fresh batch rather than repeating batch 1.
  await page.goto('/privacy')
  await expect(page.getByRole('heading', { name: 'Privacy', level: 1 })).toBeVisible({ timeout: 30_000 })
  const reloadedRoot = page.locator('[data-refreshable-home-harness="true"]')
  await expect(async () => {
    if (await reloadedRoot.count() === 0) {
      await page.evaluate(async (path) => {
        const harness = await import(path) as { mountRefreshableHome: (r?: boolean) => void }
        harness.mountRefreshableHome(false)
      }, HARNESS)
    }
    await expect(reloadedRoot.locator('main a[href^="/watch?v="]').first()).toBeVisible({ timeout: 10_000 })
  }).toPass({ timeout: 90_000 })
  await expect.poll(async () => {
    const ids = await topVideoIds(page)
    return ids.length > 0 && ids[0] !== 'v1'
  }).toBe(true)
})
