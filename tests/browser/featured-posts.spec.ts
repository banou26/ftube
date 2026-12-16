import type { Page } from '@playwright/test'

import { expect, test } from './test'

const mount = async (page: Page, owner: boolean) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.addInitScript(() => {
    localStorage.setItem('yt-client:settings', JSON.stringify({ deArrow: false, hoverPreview: false }))
    localStorage.setItem('yt-client:feed-view', JSON.stringify({ layouts: { posts: 'grid' } }))
  })
  await page.goto('/privacy')
  await page.evaluate(async ({ path, owner }) => {
    const harness = await import(path) as typeof import('./fixtures/featured-posts-harness')
    harness.mountFeaturedPosts(owner)
  }, { path: '/tests/browser/fixtures/featured-posts-harness.tsx', owner })
  const host = page.locator('[data-featured-posts]')
  await expect(host.locator('h1')).toHaveText('Featured studio')
  return host
}

for (const owner of [true, false]) {
  test(`preserves the featured row for a signed-in ${owner ? 'channel owner' : 'visitor'}`, async ({ page }) => {
    const host = await mount(page, owner)
    const customize = host.getByRole('link', { name: 'Customize channel' })
    if (owner) await expect(customize).toHaveAttribute('href', 'https://studio.youtube.com/channel/UCstudio/editing')
    else await expect(customize).toHaveCount(0)
    await expect(host.locator('h2.shelf-title')).toHaveText(['Popular videos', 'Latest posts', 'News'])
    const row = host.getByRole('region', { name: 'Latest posts' })
    await expect(row.getByRole('link', { name: 'Latest posts' })).toHaveAttribute('href', '/channel/UCstudio/posts')
    await expect(row.locator('.post-shelf-card')).toHaveCount(1)
    await expect(row.getByRole('link', { name: 'Comments' })).toHaveAttribute('href', '/post/new')
    await row.getByRole('button', { name: 'Share post' }).click()
    await expect(host).toHaveAttribute('data-copied', 'https://youtube.fkn.app/post/new')
    await row.locator('.post-more').click()
    await expect(page.getByRole('menuitem', { name: 'View post' })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: /pin/i })).toHaveCount(0)
    await page.keyboard.press('Escape')
    const like = row.getByRole('button', { name: 'Like post', exact: true })
    await like.click()
    await expect(host).toHaveAttribute('data-ratings', 'LIKE')
    await expect(like).toHaveAttribute('aria-pressed', 'true')
    await host.dispatchEvent('refuse')
    await expect(like).toHaveAttribute('aria-pressed', 'false')
    await like.click()
    await expect(host).toHaveAttribute('data-ratings', 'LIKE,LIKE')
    await like.click()
    await expect(host).toHaveAttribute('data-ratings', 'LIKE,LIKE,INDIFFERENT')
    const rich = host.getByRole('region', { name: 'News' })
    await expect(rich.getByRole('button', { name: 'Like post', exact: true })).toBeDisabled()
    await expect(rich.getByRole('link', { name: 'Comments' })).toHaveAttribute('href', '/post/older')
    await rich.getByRole('button', { name: 'Share post' }).click()
    await expect(host).toHaveAttribute('data-copied', 'https://youtube.fkn.app/post/older')
  })
}
