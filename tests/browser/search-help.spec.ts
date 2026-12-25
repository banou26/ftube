import type { Page } from '@playwright/test'

import { expect, hideFknNotice, test } from './test'

const open = async (page: Page, search: string) => {
  await hideFknNotice(page)
  await page.route('https://**', route => route.abort())
  await page.route('https://fkn.app/api*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }))
  await page.route('**/__yt_engine__/local.ts*', route => route.fulfill({
    contentType: 'text/javascript',
    body: "export { startLocalEngine } from '/tests/browser/fixtures/search-answers-engine.ts'",
  }))
  await page.goto(`/results?${search}`)
  const help = page.getByRole('main').getByRole('region', { name: 'You\'re not alone' })
  await expect(help).toBeVisible({ timeout: 30_000 })
  return help
}

/** What stands on the page above the element, but for the heading that only a screen reader has. */
const above = (page: Page) => page.getByRole('main').evaluate((main) => {
  const panel = main.querySelector('section')!
  return [...main.querySelectorAll<HTMLElement>(':scope > :not(.sr-only)')]
    .filter(part => part !== panel && part.offsetHeight > 0 && part.getBoundingClientRect().top < panel.getBoundingClientRect().top)
    .map(part => part.outerHTML.slice(0, 80))
})

test('a search for help opens on the helpline, and Show anyway brings the results under it', async ({ page }) => {
  const help = await open(page, 'search_query=hard+time&type=VIDEO')
  expect(await above(page)).toEqual([])
  await expect(help.getByRole('link', { name: 'National Helpline' })).toHaveAttribute('href', 'https://helpline.example/')
  await expect(help.getByRole('link', { name: 'Chat' })).toHaveAttribute('target', '_blank')
  await expect(help.getByRole('link', { name: 'Call 1 (866) 555-0100' })).toHaveAttribute('href', 'tel:18665550100')
  await expect(page.getByText('No results found.')).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Search tools' })).toHaveCount(0)

  await help.getByRole('link', { name: 'Show anyway' }).click()
  await expect(page.getByText('How to talk about it')).toBeVisible()
  await expect(page).toHaveURL('/results?search_query=hard+time&type=VIDEO&anyway=1')
  await expect(help.getByRole('link', { name: 'Call 1 (866) 555-0100' })).toBeVisible()
  await expect(help.getByRole('link', { name: 'Show anyway' })).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Search tools' })).toBeVisible()
  expect(await above(page)).toEqual([])
})

test('a youtube.com link that shows the results anyway does so, and the helpline fits a narrow phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  const help = await open(page, 'search_query=hard+time&sp=8AEB')
  await expect(page.getByText('How to talk about it')).toBeVisible()
  for (const name of ['National Helpline', 'Chat', 'Call 1 (866) 555-0100']) {
    const box = (await help.getByRole('link', { name }).boundingBox())!
    expect(box.height, name).toBeGreaterThanOrEqual(44)
    expect(box.x + box.width, name).toBeLessThanOrEqual(320)
    expect(box.y + box.height, `${name} without scrolling`).toBeLessThanOrEqual(640)
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
})

test('YouTube still answers a search for help with a telephone number', { tag: '@youtube' }, async ({ page }) => {
  await page.goto('/results?search_query=suicide+prevention')
  await expect(page.getByRole('main').locator('section a[href^="tel:"]')).toBeVisible({ timeout: 60_000 })
})
