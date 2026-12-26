import type { Page } from '@playwright/test'

import { installEngineHook } from './mock-engine'
import { expect, hideFknNotice, test } from './test'

test.beforeEach(async ({ page }) => {
  await hideFknNotice(page)
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await installEngineHook(page, () => {
    const post = (id: string) => ({
      id, text: 'Field notes ' + id + (id.endsWith('-1') ? ' A longer update from the author.'.repeat(38) : ''),
      publishedText: '2 hours ago', commentCountText: '3',
      author: { id: 'channel001', name: 'The Journal' },
      attachedImage: id === 'page1-1' || id === 'channel-8'
        ? 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="512" height="180"/%3E' : undefined,
    })
    const calls: string[] = []
    Object.assign(window, { __subscriptionReads: calls })
    return {
      call: ({ method, args, next }) => {
        switch (method) {
          case 'session': return { signedIn: true, name: 'Viewer', handle: 'viewer', accounts: [] }
          case 'unseenNotificationCount': return 0
          case 'subscribedChannels': return []
          case 'playlists': return { items: [], playlists: [] }
          case 'home': {
            const more = !!args[1]
            calls.push(more ? 'more home' : 'home')
            return {
              items: more ? [] : [{ id: 'home-0', title: 'Home video', badges: [], durationSeconds: 30 }],
              shorts: [], chips: [],
              posts: more ? [post('home-0'), post('home-2'), post('hidden')] : [post('home-0'), post('home-1')],
              cursor: more ? undefined : 'next',
            }
          }
          case 'subscriptions': {
            const more = !!args[0]
            calls.push(more ? 'next' : 'first')
            return {
              items: [], playlists: [],
              posts: Array.from({ length: 28 }, (_, index) => post('page' + (more ? 2 : 1) + '-' + index)),
              cursor: more ? undefined : 'next',
            }
          }
          case 'channelTags': return []
          case 'channelCommunity':
            calls.push('channel:' + String(args[1]))
            return {
              available: true, channelId: 'channel001', title: 'The Journal', sortOptions: ['Top', 'Newest'],
              appliedSort: args[1], posts: { items: [post('community'), post('unavailable')] },
            }
          case 'channel':
            return {
              channel: { id: 'channel001', name: 'The Journal' }, videos: { items: [], playlists: [] },
              tab: args[1] ?? 'HOME', availableTabs: ['HOME', 'COMMUNITY'], sortOptions: [], filterOptions: [], sortMenu: false,
              posts: args[1] === 'COMMUNITY' ? { items: Array.from({ length: 16 }, (_, i) => post('channel-' + i)) } : undefined,
              home: { shelves: [{
                title: 'Latest posts', videos: [], shorts: [], playlists: [], channels: [], games: [],
                posts: Array.from({ length: 10 }, (_, i) => post('shelf-' + i)),
              }] },
            }
          case 'post':
            if (args[0] === 'channel-8') return { ...post('channel-8'), attachedImage: '/replacement-post.svg' }
            return args[0] === 'unavailable' ? null : post(String(args[0]))
          case 'postComments': return { items: [], countText: '0' }
          default: return next(...args)
        }
      },
    }
  }, undefined)
})

const feedPath = '/feed/subscriptions?source=library'
const trail = (page: Page) => page.evaluate(() => (window as unknown as { __subscriptionReads: string[] }).__subscriptionReads)
const backButton = (page: Page) => page.getByRole('button', { name: 'Back', exact: true })

const enterPost = async (page: Page) => {
  await page.goto(feedPath)
  const layout = page.getByLabel('View subscriptions as')
  await expect(layout).toBeVisible()
  await layout.selectOption('timeline')
  await page.getByRole('group', { name: 'Content type' }).getByRole('button', { name: 'Posts', exact: true }).click()
  const search = page.getByRole('searchbox', { name: 'Search subscriptions' })
  await search.fill('notes')
  await search.blur()
  await page.locator('main > div[aria-hidden="true"]').last().scrollIntoViewIfNeeded()
  await expect.poll(() => trail(page)).toEqual(['first', 'next'])
  const card = page.locator('article.post').filter({ hasText: 'Field notes page2-18' })
  const link = card.locator('.post-date')
  await expect(page.getByRole('button', { name: 'Read more', exact: true })).toHaveCount(2)
  await link.evaluate(el => el.scrollIntoView({ block: 'center' }))
  await link.focus()
  const before = await link.evaluate(el => ({ top: el.getBoundingClientRect().top, y: scrollY, history: history.length, title: document.title }))
  expect(before.y).toBeGreaterThan(500)
  await link.press('Enter')
  await expect(page).toHaveURL(/\/post\/page2-18$/)
  await expect(page.getByRole('main').getByText('Field notes page2-18', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => history.length)).toBe(before.history + 1)
  const returned = async (offset = before.y) => {
    await expect(page).toHaveURL(feedPath)
    await expect(layout).toHaveValue('timeline')
    await expect(page.getByRole('searchbox', { name: 'Search subscriptions' })).toHaveValue('notes')
    await expect(page.getByRole('button', { name: 'Read more', exact: true })).toHaveCount(2)
    await expect(link).toBeInViewport()
    // Scroll positions round to CSS pixels while the card can start on a fractional pixel.
    const expectedTop = before.top + before.y - offset
    await expect.poll(() => link.evaluate((el, top) => Math.abs(el.getBoundingClientRect().top - top), expectedTop)).toBeLessThanOrEqual(1)
    await expect.poll(() => page.evaluate(y => Math.abs(scrollY - y), offset)).toBeLessThanOrEqual(1)
    await expect(link).toBeFocused()
    await expect(page).toHaveTitle(before.title)
    expect(await trail(page)).toEqual(['first', 'next'])
  }
  return { returned, before }
}

test('browser Back restores the loaded subscription timeline, filters and position', async ({ page }) => {
  const { returned, before } = await enterPost(page)
  await page.goBack()
  await returned()
  const view = page.getByLabel('View subscriptions as')
  await view.evaluate(el => el.setAttribute('data-original-view', ''))
  const later = await page.evaluate(async () => {
    window.scrollBy(0, 86)
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    return window.scrollY
  })
  expect(later).toBeGreaterThan(before.y)
  await page.goForward()
  await expect(backButton(page)).toBeFocused()
  await expect(page.locator('[data-original-view]')).toHaveValue('timeline')
  await backButton(page).click()
  await returned(later)
  expect(await page.evaluate(() => history.length)).toBe(before.history + 1)
})

test('the post Back button returns to the same card on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const { returned } = await enterPost(page)
  await expect(backButton(page)).toBeInViewport()
  await backButton(page).click()
  await returned()
})

test('Back keeps the comments link in place while the detail image replaces the feed thumbnail', async ({ page }) => {
  const ready = Promise.withResolvers<void>()
  await page.route('**/replacement-post.svg', async route => {
    await ready.promise
    await route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="360"/>' })
  })
  await page.goto('/@journal/posts')
  const link = page.locator('a.post-comments[href="/post/channel-8"]')
  const image = page.locator('article.post').filter({ has: link }).locator('img.post-image')
  await link.evaluate(el => el.scrollIntoView({ block: 'center' }))
  await image.evaluate(el => (el as HTMLImageElement).decode())
  await link.evaluate(el => el.scrollIntoView({ block: 'center' }))
  const position = () => link.evaluate(el => el.getBoundingClientRect().top)
  const before = await position()
  try {
    await link.click()
    await expect(image).toHaveAttribute('src', '/replacement-post.svg')
    await backButton(page).click()
    await expect(link).toBeFocused()
    await expect(image).toHaveJSProperty('complete', false)
    expect(await position()).toBeCloseTo(before, 0)
  } finally {
    ready.resolve()
  }
  await expect(image).toHaveJSProperty('naturalWidth', 1024)
  expect(await position()).toBeCloseTo(before, 0)
})

test('a direct post link offers the author’s posts and an unavailable post still has a way home', async ({ page }) => {
  await page.goto('/post/direct')
  await expect(page.getByRole('link', { name: 'Channel posts', exact: true })).toHaveAttribute('href', '/channel/channel001/posts')
  await expect(backButton(page)).toHaveCount(0)
  await page.goto('/post/unavailable')
  await expect(page.getByText("This post isn't available.")).toBeVisible()
  await expect(page.getByRole('main').getByRole('link', { name: 'Home', exact: true })).toHaveAttribute('href', '/')
})

test('a channel query stays in place behind the post, including an unavailable one', async ({ page }) => {
  const path = '/@journal/community?sort=Newest'
  await page.goto(path)
  const newest = page.getByRole('button', { name: 'Newest', exact: true })
  await expect(newest).toHaveAttribute('aria-pressed', 'true')
  const link = page.locator('a.post-comments[href="/post/community"]')
  await link.click()
  await expect(page.getByRole('main')).toHaveCount(1)
  await expect(backButton(page)).toBeVisible()
  await expect(page.getByRole('main').locator('a.post-date')).toHaveCount(0)
  await backButton(page).click()
  await expect(link).toBeFocused()
  await expect(page).toHaveURL(path)
  await page.locator('a.post-date[href="/post/unavailable"]').click()
  await expect(page.getByText("This post isn't available.")).toBeVisible()
  await backButton(page).click()
  await expect(newest).toHaveAttribute('aria-pressed', 'true')
  await expect(page).toHaveURL(path)
  expect(await trail(page)).toEqual(['channel:Newest'])
})

test('Home shows community posts once across pages and returns to the same card', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('yt-client:feed-view', JSON.stringify({ blockedKeywords: ['hidden'] })))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  const shelf = page.getByRole('region', { name: 'Community posts' })
  await expect(shelf).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('Home video', { exact: true }).first()).toBeVisible()
  await expect(shelf.locator('article.post')).toHaveCount(3)
  await expect(shelf).not.toContainText('Field notes hidden')
  const link = shelf.locator('a.post-date[href="/post/home-2"]')
  await link.scrollIntoViewIfNeeded()
  await link.click()
  await expect(page).toHaveURL(/\/post\/home-2$/)
  await backButton(page).click()
  await expect(link).toBeFocused()
  await expect(link).toBeInViewport()
  expect(await trail(page)).toEqual(['home', 'more home'])
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
})

test('a signed-out Home can show just posts and respects hidden authors and attached videos', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('yt-client:feed-view', JSON.stringify({
    blockedChannels: ['UCblocked'], home: { tags: [{ kind: 'format', value: 'Posts' }] },
  })))
  await installEngineHook(page, () => ({
    call: ({ method, args, next }) => {
      if (method === 'session') return { signedIn: false, accounts: [] }
      if (method !== 'home') return next(...args)
      const author = { id: 'UCjournal', name: 'The Journal' }
      const blocked = { id: 'UCblocked', name: 'Hidden studio' }
      return {
        items: [{ id: 'video', title: 'From this channel', badges: [] }], shorts: [], chips: [],
        posts: [
          { id: 'visible', text: 'A new issue', author },
          { id: 'hidden', text: 'Hidden by author', author: blocked },
          { id: 'attached', text: 'Hidden by video', author, attachedVideo: { id: 'clip', title: 'A clip', channel: blocked } },
        ],
      }
    },
  }))
  await page.goto('/')
  const shelf = page.getByRole('region', { name: 'Community posts' })
  await expect(shelf).toBeVisible({ timeout: 30_000 })
  await expect(shelf.locator('article.post')).toHaveCount(1)
  await expect(shelf.getByText('A new issue')).toBeVisible()
  const video = page.getByText('From this channel', { exact: true }).first()
  await expect(video).toBeVisible()
  await page.getByRole('button', { name: 'Posts', exact: true }).click()
  await expect(video).toHaveCount(0)
  await expect(shelf.getByText('A new issue')).toBeVisible()
  await expect(page.getByText('Filters hide everything on this page.')).toHaveCount(0)
})

test('View post returns to the originating shelf and its action button', async ({ page }) => {
  await page.goto('/channel/channel001')
  const shelf = page.getByRole('region', { name: 'Latest posts' })
  const card = shelf.locator('article.post').filter({ hasText: 'Field notes shelf-3' })
  const menu = card.getByRole('button', { name: 'More actions' })
  await shelf.getByRole('button', { name: 'More Latest posts', exact: true }).click()
  await expect(menu).toBeInViewport({ ratio: 1 })
  const track = shelf.locator('.track')
  let last = 0
  await expect.poll(async () => {
    const next = await track.evaluate(el => el.scrollLeft)
    const settled = next > 0 && last === next
    last = next
    return settled
  }).toBe(true)
  await menu.click()
  const offset = await menu.evaluate(el => el.getBoundingClientRect().left)
  await page.getByRole('menuitem', { name: 'View post' }).click()
  await expect(page).toHaveURL(/\/post\/shelf-3$/)
  await backButton(page).click()
  await expect(menu).toBeFocused()
  await expect(menu).toBeInViewport()
  expect(await menu.evaluate((el, left) => Math.abs(el.getBoundingClientRect().left - left), offset)).toBeLessThanOrEqual(1)
})

test('expanded posts and the scroll position survive an in-page gallery and the detail page', async ({ page }) => {
  await page.goto(feedPath)
  const feed = page.getByRole('main')
  const card = feed.locator('article.post').filter({ hasText: 'Field notes page1-1 A longer' })
  await card.getByRole('button', { name: 'Read more' }).click()
  const comments = card.locator('a.post-comments')
  await comments.evaluate(el => el.scrollIntoView({ block: 'center' }))
  const y = await page.evaluate(() => scrollY)
  await comments.click()
  await expect(backButton(page)).toBeVisible()
  const image = feed.getByRole('button', { name: 'View image full size' })
  await image.click()
  await expect(page.getByRole('dialog', { name: 'Post image viewer' })).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('dialog', { name: 'Post image viewer' })).toHaveCount(0)
  await expect(page).toHaveURL(/\/post\/page1-1$/)
  await page.goBack()
  await expect(page).toHaveURL(feedPath)
  await expect(card.getByRole('button', { name: 'Show less' })).toBeVisible()
  await expect(comments).toBeFocused()
  await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(y, 0)
})
