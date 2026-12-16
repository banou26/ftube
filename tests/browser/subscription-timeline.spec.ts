import type { Page } from '@playwright/test'

import { expect, hideFknNotice, test } from './test'

const HARNESS = '/tests/browser/fixtures/subscription-timeline-harness.tsx'
type Harness = typeof import('./fixtures/subscription-timeline-harness')

test.beforeEach(async ({ page, context }) => {
  await hideFknNotice(page)
  await context.route('https://*.sdbx.app/**', route => route.abort())
  await context.route('https://www.youtube.com/**', route => route.abort())
  await context.route('**/__yt_engine__/**', route => route.abort())
})

const mount = async (page: Page, scenario: Parameters<Harness['mountTimeline']>[0]) => {
  await page.goto('/privacy')
  await expect(page.locator('#app main')).toBeVisible({ timeout: 15_000 })
  await page.evaluate(async ({ path, scenario }) => {
    const { mountTimeline } = await import(path) as Harness
    mountTimeline(scenario)
  }, { path: HARNESS, scenario })
  return page.locator('[data-timeline-harness]')
}

const requests = (page: Page) => page.evaluate(async path => (await import(path) as Harness).requests(), HARNESS)

test('keeps loaded pages, scoped filters and mixed post forms across view and sort changes', async ({ page }) => {
  const root = await mount(page, 'feed')
  await expect(root.getByText('Video A', { exact: true })).toBeVisible()
  await expect(root.getByText('Journal A', { exact: true })).toBeVisible()
  await expect(root.getByText('Guitar', { exact: true })).toBeVisible()
  await root.locator('main > div[aria-hidden="true"]').last().scrollIntoViewIfNeeded()
  await expect.poll(() => requests(page)).toEqual({ pages: ['first', 'next'], channels: [] })
  await root.getByLabel('View subscriptions as').selectOption('timeline')
  const formats = root.getByRole('group', { name: 'Content type' })
  await formats.getByRole('button', { name: 'Posts' }).click()
  await expect(root.getByText('Video A', { exact: true })).toHaveCount(0)
  await page.evaluate(async path => (await import(path) as Harness).releasePage(), HARNESS)
  await root.getByText('Journal D', { exact: true }).scrollIntoViewIfNeeded()
  await expect(root.getByRole('button', { name: 'View image full size' })).toBeVisible()
  await expect(root.locator('article.post')).toHaveCount(3)
  await expect(root.locator('.day h2')).toHaveText(['Today', 'Yesterday', 'Date unavailable'])
  await root.getByLabel('Sort subscriptions').selectOption('Oldest')
  await expect(root.locator('.day h2')).toHaveText(['Yesterday', 'Today', 'Date unavailable'])
  await root.getByRole('button', { name: 'Date range', exact: true }).click()
  const { today, yesterday } = await page.evaluate(async path => {
    const { today, yesterday } = await import(path) as Harness
    return { today, yesterday }
  }, HARNESS)
  await root.getByLabel('From', { exact: true }).fill(today)
  await expect(root.locator('article.post')).toHaveCount(1)
  await root.getByLabel('To', { exact: true }).fill(yesterday)
  await expect(root.getByRole('alert')).toBeVisible()
  await root.getByRole('button', { name: 'Clear dates' }).click()
  await root.getByRole('searchbox').fill('guitar')
  await expect(root.locator('article.post')).toHaveCount(1)
  await expect(root.getByText('Piano')).toBeVisible()
  await root.getByRole('searchbox').clear()
  await root.getByLabel('View subscriptions as').selectOption('mixed')
  await formats.getByRole('button', { name: 'Shorts' }).click()
  await expect(root.getByText('Video C', { exact: true })).toBeVisible()
  await formats.getByRole('button', { name: 'Live' }).click()
  await expect(root.getByText('Video B', { exact: true })).toBeVisible()
  await formats.getByRole('button', { name: 'Videos' }).click()
  await root.getByRole('button', { name: 'List view' }).click()
  await expect(root.locator('article.list')).toHaveCount(1)
  await formats.getByRole('button', { name: 'All' }).click()
  await expect(root.locator('article.post')).toHaveCount(3)
  await page.setViewportSize({ width: 320, height: 700 })
  const geometry = await root.evaluate(element => ({
    overflow: element.scrollWidth - element.clientWidth,
    outside: [...element.querySelectorAll('*')]
      .filter(item => item.getBoundingClientRect().right > element.clientWidth + 0.5)
      .map(item => [item.tagName, item.className, item.getBoundingClientRect().right]),
  }))
  expect(geometry.overflow, JSON.stringify(geometry.outside)).toBeLessThanOrEqual(0)
  const controls = root.locator('.post-footer :is(button, a)')
  await expect(controls).toHaveCount(9)
  expect(await controls.evaluateAll(actions => actions.every(action => {
    const rect = action.getBoundingClientRect()
    const card = action.closest('article')!.getBoundingClientRect()
    const icon = action.querySelector('svg')!.getBoundingClientRect()
    return icon.width === 20 && icon.height === 20 && rect.left >= card.left && rect.right <= card.right && rect.bottom <= card.bottom
  }))).toBe(true)
  expect(await requests(page)).toEqual({ pages: ['first', 'next'], channels: [] })
})

test('checks only three loaded channels on demand, reports partial failures and retries a single creator', async ({ page }) => {
  const root = await mount(page, 'channels')
  await root.getByRole('button', { name: 'Posts', exact: true }).click()
  const check = root.getByRole('button', { name: 'Check channel posts' })
  await expect(check).toBeVisible()
  expect((await requests(page)).channels).toEqual([])
  await check.click()
  await expect(root.locator('summary')).toContainText('2 of 4 channels checked')
  expect((await requests(page)).channels.sort()).toEqual(['A', 'B', 'C'])
  await root.locator('summary').click()
  await expect(root.locator('details')).toContainText('Studio B')
  await root.getByRole('button', { name: 'Retry', exact: true }).click()
  await expect(root.getByText('Journal B', { exact: true })).toBeVisible()
  await root.getByRole('button', { name: 'Check next 1' }).click()
  await expect(root.locator('article.post')).toHaveCount(4)
  expect((await requests(page)).channels.sort()).toEqual(['A', 'B', 'B', 'C', 'D'])
})

test('Home reuses only matching subscription posts and signed-out views make no private reads', async ({ page }) => {
  const home = await mount(page, 'home')
  await expect(home.getByText('Guitar')).toBeVisible()
  await expect(home.getByText('Journal A')).toHaveCount(0)
  await expect(home.getByText('Video B')).toHaveCount(0)
  await expect(home.getByRole('group', { name: 'Subscription filters' })).toHaveCount(0)
  const guest = await mount(page, 'guest')
  await expect(guest.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
  expect(await requests(page)).toEqual({ pages: [], channels: [] })
})

test('a default Timeline survives temporary view changes, reload, reset and undo without changing Home', async ({ page, context }) => {
  await page.goto('/settings?section=player')
  await page.getByRole('combobox', { name: 'Search settings' }).fill('timeline')
  await page.getByRole('option', { name: /Default Subscriptions view/ }).click()
  await expect(page).toHaveURL(/settings\?section=home&setting=subscriptions-view$/)
  const preference = page.getByRole('combobox', { name: 'Default Subscriptions view' })
  await expect(preference).toBeFocused()
  await expect(preference).toHaveValue('mixed')
  await preference.selectOption('timeline')
  await page.reload()
  await expect(preference).toHaveValue('timeline')
  await page.getByRole('button', { name: 'Reset feed display' }).click()
  await expect(preference).toHaveValue('mixed')
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(preference).toHaveValue('timeline')

  // A new tab must read the saved preference without inheriting the Settings page's in-memory store.
  const visit = await context.newPage()
  await hideFknNotice(visit)
  const feed = await mount(visit, 'feed')
  const view = feed.getByLabel('View subscriptions as')
  await expect(view).toHaveValue('timeline')
  await expect(feed.getByLabel('Sort subscriptions')).toHaveValue('Newest')
  await expect(feed.locator('.day h2')).toHaveText(['Today', 'Yesterday'])
  await view.selectOption('mixed')
  await expect(feed.locator('.day')).toHaveCount(0)
  await expect(view).toHaveValue('mixed')
  const home = await mount(visit, 'home')
  await expect(home.getByText('Guitar')).toBeVisible()
  await expect(home.locator('.day')).toHaveCount(0)
  await mount(visit, 'feed')
  await expect(view).toHaveValue('timeline')
  await expect(feed.locator('.day h2')).toHaveText(['Today', 'Yesterday'])
  await visit.close()
})
