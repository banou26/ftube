import type { Page } from '@playwright/test'

import { expect, test } from './test'

const ROUTES = [
  ['shorts', '/shorts'],
  ['settings', '/settings'],
  ['account', '/account'],
  ['sign in', '/signin'],
  ['subscriptions', '/feed/subscriptions'],
  ['channels', '/feed/channels'],
  ['history', '/feed/history'],
  ['playlists', '/feed/playlists'],
  ['groups', '/feed/groups'],
  ['missing group', '/feed/groups/not-a-group'],
  ['unknown route', '/definitely-not-a-route'],
] as const

const collectPageErrors = (page: Page) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message.split('\n')[0]!.slice(0, 140)))
  return errors
}

test('renders every route without a page error', async ({ page }) => {
  test.setTimeout(240_000)
  const errors = collectPageErrors(page)

  for (const [name, path] of ROUTES) {
    await page.goto(path)
    await expect(page.locator('header[data-site-header]'), `${name} did not render`).toBeVisible({ timeout: 30_000 })
    expect(errors, `${name} raised a page error`).toEqual([])
  }
})

// Computerphile's uploads: several hundred videos, which YouTube serves as lockup rows a hundred at a time
test('lists a playlist, and its rows past the first hundred', async ({ page }) => {
  test.setTimeout(240_000)
  await page.goto('/playlist?list=UU9-y-6csu5WGm29I7JiwpnA')
  const rows = page.locator('.rows .row')
  await expect(rows.first()).toBeVisible({ timeout: 90_000 })
  expect(await rows.count()).toBe(100)
  await rows.last().scrollIntoViewIfNeeded()
  await expect.poll(() => rows.count(), { timeout: 90_000 }).toBeGreaterThan(100)
  await expect(page.getByText('Nothing in this playlist')).toHaveCount(0)
})
