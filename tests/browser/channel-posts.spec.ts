import type { Locator, Page } from '@playwright/test'

import { expect, test } from './test'

const mount = async (page: Page, mode: Parameters<typeof import('./fixtures/channel-posts-harness').mountChannelPosts>[0]) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.addInitScript(() => {
    localStorage.setItem('yt-client:settings', JSON.stringify({ deArrow: false, hoverPreview: false }))
    if (!localStorage.getItem('yt-client:feed-view')) {
      localStorage.setItem('yt-client:feed-view', JSON.stringify({ layouts: { channel: 'list' } }))
    }
  })
  await page.goto('/privacy')
  await page.evaluate(async ({ path, mode }) => {
    const harness = await import(path) as typeof import('./fixtures/channel-posts-harness')
    harness.mountChannelPosts(mode)
  }, { mode, path: '/tests/browser/fixtures/channel-posts-harness.tsx' })
  const host = page.locator('[data-posts-test]')
  await expect(host.locator('h1')).toHaveText('Post author')
  return host
}

const button = (root: Locator, name: string) => root.getByRole('button', { name, exact: true })
const postLinks = (host: Locator) => host.locator('article.post .post-date').evaluateAll(nodes => nodes.map(a => a.getAttribute('href')))

test('keeps expanded content, reactions, media and discussion across layouts and order changes', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const host = await mount(page, 'ready')
  const poll = host.locator('article.post').filter({ hasText: 'First choice' })
  const cards = host.locator('article.post')
  await expect(button(host, 'List view')).toHaveAttribute('aria-pressed', 'true')
  await expect(button(host, 'Feed display settings')).toHaveCount(0)
  expect((await cards.nth(1).boundingBox())!.y).toBeGreaterThan((await cards.first().boundingBox())!.y)
  await button(poll, 'Read more').click()
  await button(poll, 'Like post').click()
  await expect(host).toHaveAttribute('data-rate', 'poll')
  await button(host, 'Grid view').press('Enter')
  await expect(button(host, 'Grid view')).toHaveAttribute('aria-pressed', 'true')
  expect((await cards.nth(1).boundingBox())!.x).toBeGreaterThan((await cards.first().boundingBox())!.x)
  await button(host, 'Popular').click()
  await expect(button(poll, 'Show less')).toBeVisible()
  await expect(button(poll, 'Like post')).toHaveAttribute('aria-pressed', 'true')
  await expect(poll.locator('.members-only-pill')).toHaveText('Members only')
  await expect(poll.getByText('Creator', { exact: true })).toBeVisible()
  await expect(poll.getByRole('link', { name: '12 comments' })).toHaveAttribute('href', '/post/poll')
  await expect(host.locator('.post-video a').first()).toHaveAttribute('href', /watch\?v=watchme/)
  await button(host, 'View image 1 of 2 full size').click()
  await button(host, 'Next image').click()
  await expect(host.getByRole('dialog')).toContainText('2 / 2')
  await page.keyboard.press('Escape')
  await button(host, 'List view').click()
  await expect(button(poll, 'Show less')).toBeVisible()
  await expect(button(poll, 'Like post')).toHaveAttribute('aria-pressed', 'true')
  await button(host, 'Grid view').click()
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('yt-client:feed-view')!).layouts))
    .toMatchObject({ channel: 'list', posts: 'grid' })
  await expect(button(await mount(page, 'ready'), 'Grid view')).toHaveAttribute('aria-pressed', 'true')
})

test('orders all loaded posts once per ID while each continuation is in flight', async ({ page }) => {
  const host = await mount(page, 'slow')
  await expect(host).toHaveAttribute('data-cursors', 'second')
  await button(host, 'Oldest').click()
  await expect(host.getByText('Loaded posts only')).toBeVisible()
  expect(await postLinks(host)).toEqual(['/post/clip', '/post/gallery', '/post/poll'])
  await button(host, 'Popular').click()
  await host.dispatchEvent('release')
  await expect(host).toHaveAttribute('data-cursors', 'second,third')
  expect(await postLinks(host)).toEqual(['/post/hit', '/post/gallery', '/post/clip', '/post/poll'])
  await button(host, 'Oldest').click()
  await expect(host.getByText('Loaded posts only')).toBeVisible()
  await host.dispatchEvent('release')
  await expect(host.locator('article.post')).toHaveCount(5)
  await expect(host.getByText('Loaded posts only')).toHaveCount(0)
  expect(await postLinks(host)).toEqual(['/post/archive', '/post/hit', '/post/clip', '/post/gallery', '/post/poll'])
  await button(host, 'Latest').click()
  expect(await postLinks(host)).toEqual(['/post/poll', '/post/gallery', '/post/clip', '/post/hit', '/post/archive'])
  await expect(host).toHaveAttribute('data-cursors', 'second,third')
})

test('keeps the current order on retry and ignores a previous channel’s late page', async ({ page }) => {
  const retry = await mount(page, 'retry')
  await expect(button(retry, 'Try again')).toBeVisible()
  await button(retry, 'Popular').click()
  await expect(retry.getByText('Loaded posts only')).toBeVisible()
  await button(retry, 'Try again').click()
  await expect(retry.locator('article.post')).toHaveCount(4)
  expect(await postLinks(retry)).toEqual(['/post/hit', '/post/gallery', '/post/clip', '/post/poll'])
  await expect(retry).toHaveAttribute('data-cursors', 'second,second')
  const slow = await mount(page, 'slow')
  await expect(slow).toHaveAttribute('data-cursors', 'second')
  await button(slow, 'Oldest').click()
  await slow.dispatchEvent('switch')
  await expect(slow.locator('h1')).toHaveText('Other channel')
  await slow.dispatchEvent('release')
  await expect(slow).toHaveAttribute('data-released', 'second')
  await expect(button(slow, 'Latest')).toHaveAttribute('aria-pressed', 'true')
  expect(await postLinks(slow)).toEqual(['/post/other'])
})

test('omits the layout and ordering controls on an empty Posts tab', async ({ page }) => {
  const host = await mount(page, 'empty')
  await expect(host.getByText('This channel has no posts.')).toBeVisible()
  await expect(button(host, 'Grid view')).toHaveCount(0)
  await expect(button(host, 'Oldest')).toHaveCount(0)
})

test.describe('phone post grid', () => {
  test.use({ viewport: { width: 320, height: 720 }, hasTouch: true })

  test('keeps cards and choices in one screen width', async ({ page }) => {
    const host = await mount(page, 'ready')
    await button(host, 'Grid view').tap()
    await button(host, 'Oldest').tap()
    await expect(button(host, 'Oldest')).toHaveAttribute('aria-pressed', 'true')
    await expect(host.locator('article.post')).toHaveCount(3)
    expect(await host.locator('article.post, .feed-toolbar').evaluateAll(elements => elements.every(el =>
      el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= window.innerWidth,
    ))).toBe(true)
  })
})
