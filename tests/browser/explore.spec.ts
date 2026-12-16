import type { Page } from '@playwright/test'

import { expect, hideFknNotice, test } from './test'

const HARNESS = '/tests/browser/fixtures/explore-harness.tsx'

const openExplore = async (page: Page, noTrends = false) => {
  await hideFknNotice(page)
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/privacy', { waitUntil: 'domcontentloaded' })
  await expect(page.locator('[data-site-header]')).toBeVisible()
  await page.evaluate(async ([path, empty]) => {
    const harness = await import(path) as typeof import('./fixtures/explore-harness')
    harness.mountExplore(empty)
  }, [HARNESS, noTrends] as const)
  const main = page.getByRole('main', { name: 'Explore' })
  await expect(main.getByRole('heading', { level: 1, name: 'Explore' })).toHaveCount(1)
  return (name: string) => main.getByRole('region', { name, exact: true })
}

test('mixes topic trends in two browsable rows and switches only between available tabs', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const topic = await openExplore(page)
  const trending = topic('Trending')
  const tabs = trending.getByRole('tab')
  await expect(tabs).toHaveText(['Now', 'Music', 'Gaming', 'Shorts'])
  await expect(trending.getByText('Sports story', { exact: true })).toBeVisible()
  await expect(trending.getByText('Game review', { exact: true })).toHaveCount(0)
  const columns = trending.locator('.explore-column')
  await expect(columns.first().locator('article')).toHaveCount(2)
  const first = (await columns.first().boundingBox())!
  const fourth = (await columns.nth(3).boundingBox())!
  expect(first.y).toBeCloseTo(fourth.y, 0)
  expect(fourth.x + fourth.width).toBeLessThanOrEqual(1440)
  const track = trending.locator('.track')
  await trending.getByRole('button', { name: 'More Trending' }).click()
  await expect.poll(() => track.evaluate(node => node.scrollLeft)).toBeGreaterThan(first.width)
  await tabs.first().press('ArrowRight')
  await expect(tabs.nth(1)).toBeFocused()
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true')
  await expect(trending.getByText('Trending song', { exact: true })).toBeVisible()
  await expect(trending.getByText('Sports story', { exact: true })).toHaveCount(0)
  await expect.poll(() => track.evaluate(node => node.scrollLeft)).toBe(0)
  await tabs.nth(1).press('Home')
  await trending.getByRole('button', { name: 'View all trending videos' }).click()
  await expect(trending.getByRole('button', { name: 'Show fewer trending videos' })).toHaveAttribute('aria-expanded', 'true')
  await expect(trending.locator('article')).toHaveCount(17)
  await trending.getByRole('button', { name: 'Show fewer trending videos' }).click()
  await expect(trending.getByRole('button', { name: 'More Trending' })).toBeVisible()

  const music = topic('Music')
  await expect(music.getByRole('tab')).toHaveText(['New', 'Playlists', 'Top Charts'])
  await expect(music.getByText('New release', { exact: true })).toBeVisible()
  await music.getByRole('tab', { name: 'Playlists' }).click()
  await expect(music.locator('a[href="/playlist?list=PLdance"]')).toBeVisible()
  await music.getByRole('tab', { name: 'Top Charts' }).click()
  await expect(music.locator('a[href="/playlist?list=PLdance"]')).toHaveCount(0)
  await expect(music.locator('a[href="/playlist?list=PLcharts"]')).toBeVisible()
})

test('isolates missing charts and failed topics and keeps the real category links reachable', async ({ page }) => {
  const topic = await openExplore(page, true)
  await expect(topic('Trending').getByText('Trending is unavailable right now.')).toBeVisible()
  await expect(topic('Trending').getByRole('tab')).toHaveCount(0)
  await expect(topic('Gaming').getByText('Game review', { exact: true })).toBeVisible()

  const live = topic('Live')
  await live.scrollIntoViewIfNeeded()
  await live.getByRole('button', { name: 'Try again' }).click()
  await expect(live.getByText('Live video', { exact: true })).toBeVisible()
  const news = topic('News')
  await expect(news.getByText('Local news post', { exact: true })).toBeVisible()
  const column = (await news.locator('.explore-column').boundingBox())!
  const post = (await news.locator('.post-shelf-card').boundingBox())!
  expect(post.width).toBeCloseTo(column.width, 0)
  expect(post.x).toBeCloseTo(column.x, 0)
  await topic('Learning').scrollIntoViewIfNeeded()
  await expect(topic('Learning').getByText('This page is not available.')).toBeVisible()
  await expect(topic('Fashion & Beauty').getByText('Fashion Week video', { exact: true })).toBeVisible()
  await expect(topic('Technology').getByRole('link', { name: 'View all Technology' })).toHaveAttribute('href', '/hashtag/technology')
  await expect(topic('Technology').locator('svg[data-symbol="laptop_chromebook"]')).toBeVisible()
})

test('hides Shorts in every preview, even while the Shorts tab is selected, at phone width', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  const topic = await openExplore(page)
  const trending = topic('Trending')
  await trending.getByRole('tab', { name: 'Shorts' }).click()
  await expect(trending.getByText('Game clip', { exact: true })).toBeVisible()
  await topic('Technology').scrollIntoViewIfNeeded()
  await expect(topic('Technology').getByText('Chip Short', { exact: true })).toBeVisible()
  await page.evaluate(async path => {
    const harness = await import(path) as typeof import('./fixtures/explore-harness')
    harness.hideShorts()
  }, HARNESS)
  await expect(trending.getByRole('tab', { name: 'Shorts' })).toHaveCount(0)
  await expect(trending.getByRole('tab', { name: 'Now' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('[data-explore-harness] a[href^="/shorts/"]')).toHaveCount(0)
  await expect(topic('Technology').getByText('New processor', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
})
