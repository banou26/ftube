import { installMockChannel, mockVideos } from './mock-channel'
import { installEngineHook } from './mock-engine'
import { expect, test } from './test'

/* youtube.com's channel addresses, measured signed out on 2026-11-10: a tab opens at /@handle/<word> (Home at
   /featured, Live at /streams, Posts at /posts, Store at /store, a search at /search?query=), under the channel's handle
   even from its /channel/, /c/ or /user/ address, and every one of those addresses opens in place. @mkbhd's Store
   lists products with links out to them, and its Home ends with a row of posts laid
   sideways, 436 by 210px each, before Collaborations. */

const MKBHD_ID = 'UCBJycsmduvYEL83R_U4JriQ'

test('links each tab to youtube.com\'s address for it, so a middle-click opens the tab in a new page', async ({ page, context }) => {
  await installMockChannel(page, { tabs: {
    HOME: {}, VIDEOS: { videos: { items: mockVideos(3), playlists: [] } }, SHORTS: {}, LIVE: {}, RELEASES: {}, PODCASTS: {}, COURSES: {},
    SHOWS: {}, PLAYLISTS: {}, CHANNELS: {}, COMMUNITY: {}, STORE: {}, ABOUT: {},
  } })
  await page.goto('/channel/UCdemo')
  const tabs = page.getByRole('navigation', { name: 'Channel sections' })
  await expect(tabs.getByRole('link', { name: 'Home', exact: true })).toHaveAttribute('aria-current', 'page', { timeout: 60_000 })
  const links = await tabs.getByRole('link').evaluateAll(anchors => anchors.map(anchor => [anchor.textContent, anchor.getAttribute('href')]))
  expect(links).toEqual([
    ['Home', '/@demo/featured'],
    ['Videos', '/@demo/videos'],
    ['Shorts', '/@demo/shorts'],
    ['Live', '/@demo/streams'],
    ['Releases', '/@demo/releases'],
    ['Podcasts', '/@demo/podcasts'],
    ['Courses', '/@demo/courses'],
    ['Shows', '/@demo/shows'],
    ['Playlists', '/@demo/playlists'],
    ['Channels', '/@demo/channels'],
    ['Posts', '/@demo/posts'],
    ['Store', '/@demo/store'],
    ['About', '/@demo/about'],
  ])

  const opened = context.waitForEvent('page')
  await tabs.getByRole('link', { name: 'Videos', exact: true }).click({ button: 'middle' })
  const other = await opened
  await expect(other).toHaveURL('/@demo/videos')
  await other.close()
  await expect(page).toHaveURL('/channel/UCdemo')

  await tabs.getByRole('link', { name: 'Videos', exact: true }).click()
  await expect(page).toHaveURL('/@demo/videos')
  await expect(tabs.getByRole('link', { name: 'Videos', exact: true })).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('main article a[href^="/watch?v="]').first()).toBeVisible()
})

// `community` is youtube.com's old word for Posts too, and only the answer tells which of the two a channel has
test('moves /community on to Posts for a channel without a community', async ({ page }) => {
  await installMockChannel(page, { tabs: { HOME: {}, COMMUNITY: {} } })
  await installEngineHook(page, () => ({
    call: ({ method, args, next }) => method === 'channelCommunity'
      ? { available: false, sortOptions: [], posts: { items: [] } }
      : next(...args),
  }))
  await page.goto('/@demo/community?sort=Newest')
  await expect(page).toHaveURL('/@demo/posts', { timeout: 60_000 })
  await expect(page.getByRole('navigation', { name: 'Channel sections' }).getByRole('link', { name: 'Posts', exact: true })).toHaveAttribute('aria-current', 'page')
})

test('replaces an old ?tab= address rather than stacking it in history', async ({ page }) => {
  await page.goto('/settings')
  await page.goto('/@Blender?tab=VIDEOS')
  await expect(page).toHaveURL('/@Blender/videos')
  await page.goBack()
  await expect(page).toHaveURL('/settings')
})

test('lists a channel\'s products on its Store tab, each linking to its page on the store', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.route('https://*.gstatic.com/shopping**', route => route.fulfill({
    contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"/>',
  }))
  await page.goto('/privacy')
  const store = page.locator('[data-channel-store-harness]')
  const shelf = store.locator('section.store-shelf')
  // the harness's first import can add a dependency for the dev server to bundle, which reloads the page under it
  await expect(async () => {
    if (await store.count() === 0) {
      await page.evaluate(async (path) => {
        const harness = await import(path) as typeof import('./fixtures/channel-harness')
        harness.mountChannelStore()
      }, '/tests/browser/fixtures/channel-harness.tsx')
    }
    await expect(shelf).toBeVisible({ timeout: 15_000 })
  }).toPass({ timeout: 60_000 })
  await expect(store.getByRole('link', { name: 'Store', exact: true })).toHaveAttribute('aria-current', 'page')
  await expect(shelf.locator('h2')).toHaveText('Featured')
  const products = shelf.locator('a.product')
  await expect(products.locator('.product-title')).toHaveText([/^Ridge Power Bank/, 'Color Picker Sticker Pack', /\S/])
  await expect(products.locator('.product-merchant')).toHaveText(['From The Ridge', 'From MKBHD', 'From MKBHD'])
  await expect(products.locator('.product-price').first()).toHaveText('Unavailable')
  await expect(products.nth(1).locator('.product-price')).toContainText('¥1,265')
  for (const [index, address] of [/^https:\/\/ridge\.com\//, /^https:\/\/mkbhd\.com\//, /^https:\/\/mkbhd\.com\//].entries()) {
    await expect(products.nth(index)).toHaveAttribute('href', address)
    await expect(products.nth(index)).toHaveAttribute('target', '_blank')
  }
  await products.first().scrollIntoViewIfNeeded()
  await expect.poll(() => products.locator('img').first().evaluate((img: HTMLImageElement) => img.naturalWidth), {
    message: 'the first product\'s picture loads',
  }).toBeGreaterThan(0)
})

test('YouTube still lists the products of a channel\'s store', { tag: '@youtube' }, async ({ page }) => {
  await page.goto('/@mkbhd/store')
  await expect(page.locator('main section.store-shelf a.product').first()).toHaveAttribute('href', /^https:\/\/(?![\w.]*youtube\.com\/)/, { timeout: 60_000 })
})

test('ends @mkbhd\'s Home with its posts laid sideways before Collaborations', async ({ page }) => {
  test.setTimeout(240_000)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/@mkbhd')
  const posts = page.getByRole('region', { name: 'Posts', exact: true })
  await expect(posts.locator('article.post').first()).toBeVisible({ timeout: 120_000 })
  const labels = await page.locator('main section[aria-label]').evaluateAll(sections => sections.map(section => section.getAttribute('aria-label')))
  expect(labels.slice(labels.indexOf('Posts'), labels.indexOf('Posts') + 2)).toEqual(['Posts', 'Collaborations'])
  await expect(posts.locator('h2 a')).toHaveAttribute('href', `/channel/${MKBHD_ID}/posts`)

  const cards = posts.locator('article.post')
  expect(await cards.count()).toBeGreaterThan(2)
  await expect(cards.first().locator('.post-date')).toHaveAttribute('href', /^\/post\/[\w-]+$/)
  const boxes = await cards.evaluateAll(articles => articles.slice(0, 2).map(article => {
    const box = article.getBoundingClientRect()
    return { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) }
  }))
  expect(boxes[0]).toMatchObject({ width: 436, height: 210 })
  expect(boxes[1]).toMatchObject({ x: boxes[0]!.x + 444, y: boxes[0]!.y })
  // a post's picture sits beside its text, as youtube.com draws it
  const pictured = cards.filter({ has: page.locator('img.post-image') }).first()
  const [text, picture] = await Promise.all([pictured.locator('.post-text').boundingBox(), pictured.locator('img.post-image').boundingBox()])
  expect(picture!.x).toBeGreaterThan(text!.x + text!.width - 1)
  expect(picture!.width).toBe(116)
  await expect(posts.getByRole('button', { name: 'More Posts', exact: true })).toBeVisible()
})
