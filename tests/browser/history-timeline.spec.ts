import type { Locator, Page } from '@playwright/test'

import { expect, test } from './test'

const mount = async (page: Page, mode: Parameters<typeof import('./fixtures/history-timeline-harness').mountTimeline>[0]) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.addInitScript(() => localStorage.setItem('yt-client:settings', JSON.stringify({ deArrow: false, hoverPreview: false })))
  await page.goto('/privacy')
  const host = page.locator('[data-history-timeline]')
  // Vite can reload the page when the first Yoga harness import updates its dependencies.
  await expect(async () => {
    if (!await host.count()) {
      await page.evaluate(async ({ path, mode }) => {
        const harness = await import(path) as typeof import('./fixtures/history-timeline-harness')
        harness.mountTimeline(mode)
      }, { path: '/tests/browser/fixtures/history-timeline-harness.tsx', mode })
    }
    await expect(host.getByText('New lesson', { exact: true })).toBeVisible({ timeout: 3_000 })
  }).toPass({ timeout: 30_000 })
  return host
}

const button = (host: Locator, name: string) => host.getByRole('button', { name, exact: true })
const days = (host: Locator) => host.locator('time').evaluateAll(nodes => nodes.map(node => node.getAttribute('datetime')))
const remove = (host: Locator) => button(host, 'Remove New lesson from watch history').press('Enter')

test('keeps watch days, playback progress and search results across layouts and date filters', async ({ page }) => {
  const host = await mount(page, 'signed')
  await expect(button(host, 'List view')).toHaveAttribute('aria-pressed', 'true')
  expect(await days(host)).toEqual(['2026-01-03', '2025-12-31'])
  await expect(host.getByRole('heading', { name: 'Date unavailable' })).toBeVisible()
  await button(host, 'Grid view').click()
  await expect(host.locator('.entries.grid')).toHaveCount(3)
  await expect(host.locator('.entry').first().locator('.progress span')).toHaveAttribute('style', /47%/)
  await button(host, 'Live').click()
  await expect(host.locator('.entry')).toHaveCount(2)
  await expect(host.getByText('Live class', { exact: true })).toBeVisible()
  await expect(host.getByText('Class replay', { exact: true })).toBeVisible()
  await button(host, 'All').click()
  await button(host, 'Date range').click()
  await host.getByLabel('From', { exact: true }).fill('2025-12-31')
  await host.getByLabel('To', { exact: true }).fill('2025-12-31')
  expect(await days(host)).toEqual(['2025-12-31'])
  await expect(host.locator('.entry')).toHaveCount(2)
  const search = host.getByRole('searchbox')
  await search.fill('lesson')
  await search.press('Enter')
  await expect(host).toHaveAttribute('data-last-read', 'lesson')
  await expect(host.locator('.entry')).toHaveCount(1)
  await expect(host.getByText('Class replay', { exact: true })).toBeVisible()
  expect(await days(host)).toEqual(['2025-12-31'])
  await host.getByLabel('From', { exact: true }).fill('2026-01-03')
  await expect(host.getByRole('alert')).toContainText('Choose an end date')
  await button(host, 'Clear dates').click()
  await expect(host.locator('.entry')).toHaveCount(3)
  await expect(host.getByRole('heading', { name: 'Date unavailable' })).toBeVisible()
  await button(host, 'List view').click()
  await expect(host.locator('.entries.list')).toHaveCount(3)
})

test('orders loaded days while paging, without duplicating a repeated video', async ({ page }) => {
  const host = await mount(page, 'slow')
  await expect(host).toHaveAttribute('data-last-read', 'second')
  await button(host, 'Oldest').click()
  await expect(host.getByText('Loaded history only')).toBeVisible()
  await host.dispatchEvent('release')
  await expect(host.getByText('Old lesson', { exact: true })).toBeVisible()
  expect(await days(host)).toEqual(['2025-11-05', '2025-12-31', '2026-01-03'])
  await expect(host.getByText('Class replay', { exact: true })).toHaveCount(1)
  await button(host, 'Load more').click()
  await expect(host.getByText('Last lesson', { exact: true })).toBeVisible()
  await expect(host.getByText('Loaded history only')).toHaveCount(0)
  expect(await days(host)).toEqual(['2025-11-04', '2025-11-05', '2025-12-31', '2026-01-03'])
  await button(host, 'Newest').click()
  expect(await days(host)).toEqual(['2026-01-03', '2025-12-31', '2025-11-05', '2025-11-04'])
})

test('Undo cancels a history write and clearing retires any queued removals', async ({ page }) => {
  const host = await mount(page, 'signed')
  await remove(host)
  await expect(host.getByText('New lesson', { exact: true })).toHaveCount(0)
  await button(host, 'Undo').click()
  await expect(host.getByText('New lesson', { exact: true })).toBeVisible()
  await host.dispatchEvent('commit')
  expect(await host.getAttribute('data-removals')).toBeNull()
  await button(host, 'Grid view').click()
  await remove(host)
  await button(host, 'Clear all watch history').click()
  await button(page.getByRole('dialog'), 'Clear watch history').click()
  await expect(host.getByRole('heading', { name: 'Nothing watched yet' })).toBeVisible()
  await expect(button(host, 'Undo')).toHaveCount(0)
  await host.dispatchEvent('commit')
  expect(await host.getAttribute('data-removals')).toBeNull()
})

for (const mode of ['signed', 'refused'] as const) {
  test(`a deferred write updates History once and rolls back only on refusal (${mode})`, async ({ page }) => {
    const host = await mount(page, mode)
    await remove(host)
    await host.dispatchEvent('commit')
    await expect(host).toHaveAttribute('data-removals', 'new')
    await expect(host.getByText('New lesson', { exact: true })).toHaveCount(mode === 'signed' ? 0 : 1)
    await expect(button(host, 'Undo')).toHaveCount(0)
    await host.dispatchEvent('commit')
    await expect(host).toHaveAttribute('data-removals', 'new')
  })
}

test.describe('imported watch days on a phone', () => {
  test.use({ viewport: { width: 320, height: 720 }, hasTouch: true })

  test('filters only the browser copy without showing account controls', async ({ page }) => {
    const host = await mount(page, 'imported')
    await expect(host.getByText('Partial import')).toBeVisible()
    await expect(host.getByRole('button', { name: /Remove .* from watch history/ })).toHaveCount(0)
    await expect(button(host, 'Clear all watch history')).toHaveCount(0)
    await button(host, 'Grid view').tap()
    await button(host, 'Oldest').tap()
    expect(await days(host)).toEqual(['2025-11-05', '2026-01-03'])
    await button(host, 'Live').tap()
    await expect(host.getByText('Live class', { exact: true })).toBeVisible()
    await button(host, 'All').tap()
    await button(host, 'Date range').tap()
    await host.getByLabel('To', { exact: true }).fill('2025-11-05')
    await host.getByRole('searchbox').fill('lesson')
    await expect(host.locator('.entry')).toHaveCount(1)
    await expect(host.getByText('Old lesson', { exact: true })).toBeVisible()
    const overflow = await host.locator('.controls, .date-inputs, .entry').evaluateAll(nodes => nodes.flatMap(el => {
      const { right } = el.getBoundingClientRect()
      const excess = el.scrollWidth - el.clientWidth
      return excess > 0 || right > window.innerWidth + 1 ? [{ className: el.className, right, excess }] : []
    }))
    expect(overflow).toEqual([])
    expect(await host.getAttribute('data-last-read')).toBeNull()
  })
})
