import type { Locator, Page } from '@playwright/test'

import { installFakeBar, setFknBar } from './fkn-bar-helper'
import { expect, test } from './test'

const button = (root: Locator, name: string) => root.getByRole('button', { name, exact: true })
const summary = (page: Page) => page.getByRole('dialog', { name: 'Rewind', exact: true })
const yearButton = (dialog: Locator) => dialog.getByRole('button', { name: /^Rewind year,/ })
const chooseYear = async (dialog: Locator, year: string) => {
  await yearButton(dialog).click()
  await dialog.getByRole('menuitemradio', { name: year, exact: true }).click()
  await expect(yearButton(dialog)).toHaveText(year)
  await expect(yearButton(dialog)).toBeFocused()
}
const mount = async (page: Page, mode: Parameters<typeof import('./fixtures/rewind-harness').mountRewind>[0]) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.addInitScript(() => {
    localStorage.setItem('yt-client:settings', JSON.stringify({ deArrow: false, hoverPreview: false }))
    localStorage.setItem('yt-client:feed-view', JSON.stringify({ blockedChannels: ['UChidden'] }))
  })
  await page.goto('/privacy')
  const host = page.locator('[data-rewind-test]')
  await expect(async () => {
    if (!await host.count()) {
      await page.evaluate(async ({ path, mode }) => {
        const harness = await import(path) as typeof import('./fixtures/rewind-harness')
        harness.mountRewind(mode)
      }, { path: '/tests/browser/fixtures/rewind-harness.tsx', mode })
    }
    await expect(button(host, mode === 'guest' ? 'Sign in' : mode === 'header' ? 'Account menu' : 'Rewind')).toBeVisible({ timeout: 3_000 })
  }).toPass({ timeout: 30_000 })
  return host
}

test('opens on demand, summarizes per year and restores keyboard focus without sharing activity', async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 900 })
  const host = await mount(page, 'account')
  const trigger = button(host, 'Rewind')
  const dialog = summary(page)
  expect(await host.getAttribute('data-reads')).toBeNull()
  const traffic: string[] = []
  page.on('request', request => {
    if (/rewind-[abc]\b|UCyear|Yearly(?:%20|\+| )workshop/i.test(request.url() + (request.postData() ?? ''))) {
      traffic.push(request.resourceType())
    }
  })
  await trigger.press('Enter')
  await expect(button(dialog, 'Close')).toBeFocused()
  await expect(dialog.locator('dd')).toHaveText(['3', '1', '2'])
  await expect(dialog.locator('li .creator')).toHaveText(['Yearly workshop', 'Film lab'])
  await expect(dialog).toContainText('History paused')
  await expect(dialog).toContainText('Loaded history only')
  await expect(dialog).toContainText('Undated videos excluded')
  await expect(dialog).not.toContainText(/Private fixture|Hidden studio|hours|minutes|likes|topics/i)
  await expect(dialog.locator('a, img, [aria-label*=Share]')).toHaveCount(0)
  await expect(host).toHaveAttribute('data-reads', 'first')
  await button(dialog, 'Shorts').click()
  await expect(dialog.locator('dd')).toHaveText(['1', '1', '1'])
  await button(dialog, 'All').click()
  await chooseYear(dialog, '2024')
  await expect(dialog.locator('dd')).toHaveText(['1', '1', '1'])
  await button(dialog, 'Load earlier history').press('Enter')
  await expect(dialog.locator('dd')).toHaveText(['2', '2', '2'])
  await expect(dialog).not.toContainText('Loaded history only')
  await chooseYear(dialog, '2019')
  await expect(dialog).toContainText('No dated videos for 2019.')
  await expect(dialog.locator('li, dd')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toBeFocused()
  await expect(host).toHaveAttribute('data-reads', 'first,older')
  expect(await host.getAttribute('data-unexpected')).toBeNull()
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage])))
    .not.toMatch(/rewind-[abc]|UCyear|Yearly workshop/)
  expect(traffic).toEqual([])
})

test('keeps the year menu compact and navigable on a short laptop display', async ({ page }) => {
  await page.setViewportSize({ width: 1512, height: 780 })
  const host = await mount(page, 'account')
  await button(host, 'Rewind').click()
  const dialog = summary(page)
  const trigger = yearButton(dialog)
  await button(dialog, 'Shorts').click()
  await trigger.press('Enter')
  const menu = dialog.getByRole('menu', { name: 'Rewind year' })
  await expect(menu).toBeInViewport({ ratio: 1 })
  const current = menu.getByRole('menuitemradio', { checked: true })
  await expect(current).toBeFocused()
  expect((await menu.boundingBox())!.height).toBeLessThanOrEqual(220)
  expect(await current.evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeLessThanOrEqual(16)
  await page.keyboard.press('End')
  const firstYear = menu.getByRole('menuitemradio', { name: '2005' })
  await expect(firstYear).toBeFocused()
  await expect(firstYear).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('Enter')
  await expect(trigger).toHaveText('2005')
  await expect(trigger).toBeFocused()
  await expect(button(dialog, 'Shorts')).toHaveAttribute('aria-pressed', 'true')
  await page.setViewportSize({ width: 1024, height: 480 })
  await trigger.press('ArrowDown')
  await expect(firstYear).toBeFocused()
  await expect(firstYear).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('Home')
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(trigger).toBeFocused()
  await expect(trigger).toHaveText('2005')
  await expect(host).toHaveAttribute('data-reads', 'first')
})

test('a failed older page preserves the visible year and can be retried', async ({ page }) => {
  const host = await mount(page, 'retry')
  await button(host, 'Rewind').click()
  const dialog = summary(page)
  await chooseYear(dialog, '2024')
  await button(dialog, 'Load earlier history').click()
  await expect(dialog.locator('dd')).toHaveText(['1', '1', '1'])
  await button(dialog, 'Try again').click()
  await expect(dialog.locator('dd')).toHaveText(['2', '2', '2'])
  await expect(host).toHaveAttribute('data-reads', 'first,older,older')
})

test('switching accounts closes a pending report and ignores its late reply', async ({ page }) => {
  const host = await mount(page, 'switch')
  await button(host, 'Rewind').click()
  await expect(host).toHaveAttribute('data-reads', 'first')
  await host.dispatchEvent('switch')
  await expect(summary(page)).toHaveCount(0)
  await expect(host).toHaveAttribute('data-reads', 'first')
  await button(host, 'Rewind').click()
  await expect(summary(page)).toContainText('Other studio')
  await host.dispatchEvent('release')
  await expect(host).toHaveAttribute('data-released', 'yes')
  await expect(summary(page).locator('.creator')).toHaveText(['Other studio'])
})

test('History reuses its existing page and a cleared history has no previous rankings', async ({ page }) => {
  const host = await mount(page, 'history')
  await expect(host.getByText('Private fixture rewind-a', { exact: true })).toBeVisible()
  await button(host, 'Rewind').click()
  const dialog = summary(page)
  await expect(dialog.locator('dd')).toHaveText(['3', '1', '2'])
  await expect(host).toHaveAttribute('data-reads', 'first')
  await button(dialog, 'Close').click()
  await button(host, 'Clear all watch history').click()
  await button(page.getByRole('dialog'), 'Clear watch history').click()
  await expect(host.getByText('Nothing watched yet')).toBeVisible()
  await button(host, 'Rewind').click()
  await expect(dialog).toContainText('No dated videos')
  await expect(dialog.locator('li')).toHaveCount(0)
})

test('keeps the header free of Rewind and history requests for guests and signed-in viewers', async ({ page }) => {
  const guest = await mount(page, 'guest')
  await expect(button(guest, 'Rewind')).toHaveCount(0)
  expect(await guest.getAttribute('data-reads')).toBeNull()
  await guest.evaluate(node => node.remove())

  const signedIn = await mount(page, 'header')
  await expect(button(signedIn, 'Rewind')).toHaveCount(0)
  expect(await signedIn.getAttribute('data-reads')).toBeNull()
})

test('leaves search and Settings in reach with downloads, a hosted party and a docked FKN bar', async ({ page }) => {
  await installFakeBar(page, 'docked')
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/privacy')
  const path = '/tests/browser/fixtures/header-harness.tsx'
  const header = page.locator('[data-header-harness="signed-in"] header')
  try {
    // Loading the header fixture can cause Vite to restart the page on the first import.
    await expect(async () => {
      if (!await header.count()) {
        await page.evaluate(async path => {
          const fixture = await import(path) as typeof import('./fixtures/header-harness')
          document.documentElement.dataset.engine = 'ready'
          document.getElementById('app')!.hidden = true
          fixture.mountHeader('signed-in', 0, '/privacy', { activeDownload: true, activeParty: true })
        }, path)
      }
      await expect(header.getByRole('button', { name: /^Downloads/ })).toBeVisible({ timeout: 3000 })
    }).toPass({ timeout: 30_000 })
    for (const width of [657, 900, 1120, 1280]) {
      await page.setViewportSize({ width, height: 820 })
      await setFknBar(page, 'docked')
      const trigger = button(header, 'Rewind')
      await expect(trigger).toHaveCount(0)
      const search = header.getByRole('combobox', { name: 'Search', exact: true })
      await search.focus()
      expect((await search.boundingBox())!.width).toBeGreaterThan(64)
      const gear = (await header.getByRole('link', { name: 'Settings', exact: true }).boundingBox())!
      const bell = (await button(header, 'Notifications').boundingBox())!
      const profile = (await button(header, 'Account menu').boundingBox())!
      expect(gear.x).toBeGreaterThanOrEqual(bell.x + bell.width)
      expect(gear.x + gear.width).toBeLessThanOrEqual(profile.x)
      expect(profile.x + profile.width).toBeLessThanOrEqual(width)
    }
  } finally {
    await page.evaluate(async path => {
      const fixture = await import(path) as typeof import('./fixtures/header-harness')
      fixture.clearHarnessDownloads()
    }, path)
  }
})

test.describe('compact Rewind', () => {
  test.use({ viewport: { width: 320, height: 680 }, hasTouch: true })

  test('uses only the imported copy on the phone', async ({ page }) => {
    const host = await mount(page, 'import')
    await button(host, 'Rewind').tap()
    const dialog = summary(page)
    await yearButton(dialog).tap()
    await dialog.getByRole('menuitemradio', { name: '2024' }).tap()
    await expect(dialog.locator('dd')).toHaveText(['2', '2', '2'])
    await expect(dialog).toContainText('Imported history')
    await expect(dialog).toContainText('Partial import')
    await expect(dialog).not.toContainText('Hidden studio')
    await expect(button(dialog, 'Load earlier history')).toHaveCount(0)
    expect(await dialog.locator('.body').evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
    await button(dialog, 'Close').tap()
    expect(await host.getAttribute('data-reads')).toBeNull()
  })
})
