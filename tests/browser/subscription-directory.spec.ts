import type { Page } from '@playwright/test'

import { expect, hideFknNotice, test } from './test'

const mount = async (page: Page, largeDirectory = false, failDirectoryOnce = false) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await hideFknNotice(page)
  await page.goto('/privacy')
  await page.evaluate(async ([largeDirectory, failDirectoryOnce]) => {
    const path = '/tests/browser/fixtures/menu-data-harness.tsx'
    const { mountChannelsSurface } = await import(path) as typeof import('./fixtures/menu-data-harness')
    document.getElementById('app')!.hidden = true
    history.replaceState(null, '', '/feed/channels')
    mountChannelsSurface({ largeDirectory, failDirectoryOnce })
  }, [largeDirectory, failDirectoryOnce] as const)
  const host = page.locator('[data-channels-harness]')
  await expect(host.getByRole('heading', { name: 'All subscriptions' })).toBeVisible()
  return host
}

test('matches the final creator past 20 pages while keeping directory and guide rows bounded', async ({ page }) => {
  const host = await mount(page, true)
  const main = host.getByRole('main')
  const guide = host.getByRole('navigation', { name: 'Guide' })
  await expect(main.locator('.count')).toHaveText('1100 channels')
  const rows = main.locator('.list .row')
  await expect(rows).toHaveCount(48)
  const next = main.getByRole('button', { name: 'Next directory page' })
  await next.press('Enter')
  await expect(next).toBeFocused()
  await expect(rows.first().locator('.name')).toHaveText('Creator 49')
  const search = main.getByRole('searchbox', { name: 'Filter channels' })
  await search.fill('Creator 1100')
  await expect(search).toBeFocused()
  await expect(rows).toHaveCount(1)
  await expect(rows.locator('.name')).toHaveText('Creator 1100')
  await expect(main.locator('.count')).toHaveText('1 of 1100 channels')
  await expect(guide.locator('.channel-name')).toHaveCount(7)
  const shortcuts = guide.getByRole('searchbox', { name: 'Filter guide subscriptions' })
  await shortcuts.fill('Creator 1100')
  await expect(shortcuts).toBeFocused()
  await expect(guide.locator('.channel-name')).toHaveText(['Creator 1100'])
  await expect(host).not.toHaveAttribute('data-upload-lookups')
})

test('retains matches and a partial count on directory failure and retries without discarding the filter', async ({ page }) => {
  const host = await mount(page, true, true)
  const main = host.getByRole('main')
  await expect(main.getByRole('alert')).toContainText('Could not load all subscriptions.')
  await expect(main.locator('.count')).toHaveText('100 channels loaded')
  await expect(main.locator('.list .row')).toHaveCount(48)
  const search = main.getByRole('searchbox', { name: 'Filter channels' })
  await search.fill('Creator 1100')
  await expect(main.getByText('No matching channels')).toHaveCount(0)
  await main.getByRole('button', { name: 'Try again' }).click()
  await expect(search).toHaveValue('Creator 1100')
  await expect(main.locator('.count')).toHaveText('1 of 1100 channels')
  await expect(main.locator('.list .row .name')).toHaveText('Creator 1100')
  await expect(main.getByRole('alert')).toHaveCount(0)
})
