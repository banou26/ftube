import type { SourcePost } from '../../src/sources/types'

import { holdAnswers, installMockChannel, mockVideos, releaseAnswer, still } from './mock-channel'
import { installEngineHook } from './mock-engine'
import { expect, plainTest, test } from './test'

const CHANNEL_ID = 'UCSMOQeBJ2RAnuFungnQOxLg'

test('refuses a segment that is not a tab', async ({ page }) => {
  const notFound = page.getByText('This page isn\'t available. Sorry about that.', { exact: true })
  await page.goto('/@Blender/nonsense')
  await expect(notFound).toBeVisible()
  await expect(page).toHaveURL('/@Blender/nonsense')

  await page.goto('/nonsense/videos')
  await expect(notFound).toBeVisible()
})

test('lands a channel handle on its Home tab, with the featured video and the shelves', async ({ page }) => {
  test.setTimeout(180_000)
  await page.goto('/@RickAstleyYT')
  const tabs = page.getByRole('navigation', { name: 'Channel sections' })
  await expect(tabs.getByRole('link', { name: 'Home', exact: true })).toHaveAttribute('aria-current', 'page', { timeout: 120_000 })
  await expect(page).toHaveURL('/@RickAstleyYT')
  const featured = page.getByRole('region', { name: 'Featured video' })
  await expect(featured.locator('h2 a')).toHaveAttribute('href', /^\/watch\?v=/)
  // youtube.com leaves 24px between the tab bar and the featured video
  const [tabsBox, thumbBox] = await Promise.all([tabs.boundingBox(), featured.locator('a').first().boundingBox()])
  if (!tabsBox || !thumbBox) throw new Error('the tab bar or the featured video is not laid out')
  const gap = thumbBox.y - (tabsBox.y + tabsBox.height)
  expect(gap).toBeGreaterThanOrEqual(20)
  expect(gap).toBeLessThanOrEqual(26)
  const shelves = page.locator('main section[aria-label]:not([aria-label="Featured video"])')
    .filter({ has: page.locator('a[href^="/watch?v="], a[href^="/shorts/"]') })
  expect(await shelves.count()).toBeGreaterThanOrEqual(2)
  await expect(shelves.first().locator('h2')).not.toBeEmpty()

  // and the shelves fit a phone's width
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.locator('main .arrow.right').first()).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
})

test('names the tabs like youtube.com and sorts Videos by chips', async ({ page }) => {
  await installMockChannel(page, { tabs: {
    VIDEOS: { videos: { items: mockVideos(3, 'New video'), playlists: [] }, sortOptions: ['Latest', 'Popular', 'Oldest'], appliedSort: 'Latest' },
    COMMUNITY: {},
  } })
  await installEngineHook(page, (oldest) => ({
    call: async ({ method, args, next }) => {
      const answer = await next(...args)
      if (method !== 'channel' || args[2] !== 'Oldest') return answer
      return { ...answer as object, appliedSort: 'Oldest', videos: { items: oldest, playlists: [] } }
    },
  }), [{ ...mockVideos(1, 'First video')[0]!, id: 'oldvid00001' }])
  await page.goto('/@demo/videos')
  const tabs = page.getByRole('navigation', { name: 'Channel sections' })
  await expect(tabs.getByRole('link', { name: 'Videos', exact: true })).toHaveAttribute('aria-current', 'page', { timeout: 60_000 })
  await expect(tabs.getByRole('link', { name: 'Posts', exact: true })).toBeVisible()
  await expect(tabs.getByText('Community')).toHaveCount(0)

  const first = page.locator('main article a.thumb').first()
  await expect(page.getByRole('button', { name: 'Latest', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: 'Popular', exact: true })).toBeVisible()
  await expect(first).toHaveAttribute('href', '/watch?v=demovid0001')
  await page.getByRole('button', { name: 'Oldest', exact: true }).click()
  await expect(page).toHaveURL('/@demo/videos?sort=Oldest')
  await expect(page.getByRole('button', { name: 'Oldest', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(first).toHaveAttribute('href', '/watch?v=oldvid00001')
})

plainTest('YouTube still sorts a channel\'s videos, and gives its numbers, Shorts, posts and links', { tag: ['@youtube', '@watchdog'] }, async ({ page }) => {
  await page.goto('/@RickAstleyYT/videos')
  const first = page.locator('main article a.thumb').first()
  await expect(first, 'no video came').toHaveAttribute('href', /^\/watch\?v=/, { timeout: 60_000 })
  const latest = (await first.getAttribute('href'))!
  await page.getByRole('button', { name: 'Oldest', exact: true }).click()
  await expect(first, 'the oldest video did not come').not.toHaveAttribute('href', latest, { timeout: 30_000 })
  // it took the words of these away on 2026-12-25
  await expect(page.locator('main'), 'its subscribers and videos did not come').toContainText(/@RickAstleyYT • [\d.,]+[KMB]? subscribers • [\d.,]+[KMB]? videos/)
  const tabs = page.getByRole('navigation', { name: 'Channel sections' })
  await tabs.getByRole('link', { name: 'Shorts', exact: true }).click()
  await expect(page.locator('main article.tile .views').first(), 'a Short came without its views').toHaveText(/^[\d.,]+[KMB]? views$/, { timeout: 30_000 })
  await tabs.getByRole('link', { name: 'Posts', exact: true }).click()
  await expect(page.locator('main article.post').first(), 'no post came').toBeVisible({ timeout: 30_000 })
  await tabs.getByRole('link', { name: 'About', exact: true }).click()
  const about = page.getByRole('region', { name: 'About', exact: true })
  await expect(about.locator('.about-links a').first(), 'no link came').toBeVisible({ timeout: 30_000 })
  await expect(about.locator('.about-details li').first()).toBeVisible()
})

test('opens a channel\'s Playlists tab in a compact grid that keeps its shows, and its Shows tab', async ({ page }) => {
  test.setTimeout(240_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/@mkbhd/playlists')
  const tabs = page.getByRole('navigation', { name: 'Channel sections' })
  const cards = page.locator('main .playlist-grid a.playlist-link')
  await expect(cards.filter({ hasText: /\d+ episodes/ }).first()).toBeVisible({ timeout: 120_000 })
  await expect(cards.filter({ hasText: /\d+ videos?/ }).first()).toBeVisible()
  await expect(page.locator('main h1')).toHaveText('Marques Brownlee')
  await expect(page).toHaveTitle('Marques Brownlee - FTube')
  const columns = await cards.evaluateAll(links => {
    const boxes = links.map(link => link.getBoundingClientRect())
    return boxes.filter(box => Math.abs(box.top - boxes[0]!.top) < 2).length
  })
  expect(columns).toBeGreaterThanOrEqual(4)

  await tabs.getByRole('link', { name: 'Shows', exact: true }).click()
  await expect(page).toHaveURL('/@mkbhd/shows')
  await expect(tabs.getByRole('link', { name: 'Shows', exact: true })).toHaveAttribute('aria-current', 'page', { timeout: 120_000 })
  const labels = await tabs.getByRole('link').allTextContents()
  expect(labels.indexOf('Shows')).toBe(labels.indexOf('Live') + 1)
  expect(labels.indexOf('Playlists')).toBe(labels.indexOf('Shows') + 1)
  // youtube.com's show cards: the episode count over the still, the channel's name under the title
  await expect(cards.first()).toContainText('Marques Brownlee')
  await expect(cards.first()).toHaveAttribute('href', /^\/playlist\?list=PL/)
  await expect(cards.first()).toContainText(/\d+ episodes/)
})

test('shows youtube.com\'s own line for a channel that does not exist', async ({ page }) => {
  test.setTimeout(180_000)
  await page.goto('/channel/UCzzzzzzzzzzzzzzzzzzzzzz')
  await expect(page.locator('main .status')).toHaveText('This channel does not exist.', { timeout: 120_000 })
})

test('says in one line that a channel did not load, never the raw error', async ({ page }) => {
  test.setTimeout(180_000)
  await installEngineHook(page, () => ({
    call: ({ method, args, next }) => {
      if (method === 'channel') return Promise.reject(new Error('Tab "featured" not found'))
      return next(...args)
    },
  }))
  await page.goto(`/channel/${CHANNEL_ID}`)
  const alert = page.locator('main').getByRole('alert')
  await expect(alert.locator('p')).toHaveText('Something went wrong.', { timeout: 120_000 })
  await expect(alert.getByRole('button', { name: 'Try again' })).toBeVisible()
  await expect(page.locator('main')).not.toContainText('featured')
})

test('draws a channel\'s Shorts tab like youtube.com and opens a Short in the Shorts player', async ({ page }) => {
  test.setTimeout(240_000)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/@MKBHD/shorts')
  const tabs = page.getByRole('navigation', { name: 'Channel sections' })
  await expect(tabs.getByRole('link', { name: 'Shorts', exact: true })).toHaveAttribute('aria-current', 'page', { timeout: 120_000 })
  const thumbs = page.locator('main article a.thumb')
  await expect(thumbs.first()).toBeVisible({ timeout: 60_000 })
  const layout = () => thumbs.evaluateAll(links => {
    const boxes = links.map(link => link.getBoundingClientRect())
    return {
      columns: boxes.filter(box => Math.round(box.top) === Math.round(boxes[0]!.top)).length,
      x: Math.round(boxes[0]!.left),
      width: Math.round(boxes[0]!.width),
      height: Math.round(boxes[0]!.height),
    }
  })
  // youtube.com's first tile on @MKBHD's Shorts tab, measured signed out on 2026-11-10
  for (const [width, expected] of [
    [1920, { columns: 6, x: 442, width: 209, height: 313 }],
    [412, { columns: 1, x: 113, width: 182, height: 273 }],
    [1280, { columns: 5, x: 147, width: 208, height: 311 }],
  ] as const) {
    await page.setViewportSize({ width, height: 900 })
    await expect.poll(layout, { message: `the tiles at ${width}px` }).toEqual(expected)
  }
  // a letterboxed still would show its bars at the tile's sides
  await expect.poll(() => thumbs.first().locator('img').evaluate((img: HTMLImageElement) => img.naturalHeight > img.naturalWidth), {
    message: 'the first tile\'s still is portrait',
  }).toBe(true)

  const hrefs = await page.locator('main article a').evaluateAll(links => links.map(link => link.getAttribute('href')))
  expect(hrefs.length).toBeGreaterThan(10)
  for (const href of hrefs) expect(href).toMatch(/^\/shorts\/[\w-]{11}$/)

  const href = (await thumbs.first().getAttribute('href'))!
  await thumbs.first().click()
  await expect(page).toHaveURL(href)
  const slide = page.locator(`[data-short-id="${href.slice('/shorts/'.length)}"]`)
  await expect(slide).toBeVisible({ timeout: 60_000 })
  await expect(slide.locator('video')).toBeAttached()
})

test('a channel\'s Posts tab shows skeletons until its one answer, which holds the posts', async ({ page }) => {
  const post = (id: string): SourcePost => ({ id, text: `Field notes ${id}`, publishedText: '2 hours ago', author: { id: 'UCdemo', name: 'Demo studio' } })
  await installMockChannel(page, { tabs: { COMMUNITY: { posts: { items: [post('one'), post('two')] } } } })
  await holdAnswers(page, ['channel'])
  await installEngineHook(page, () => {
    const methods: string[] = []
    Object.assign(window, { __channelPostRpc: methods })
    return {
      call: ({ method, args, next }) => {
        methods.push(method)
        return next(...args)
      },
    }
  })
  const methods = () => page.evaluate(() => (window as unknown as { __channelPostRpc: string[] }).__channelPostRpc)
  await page.goto('/@demo/posts')
  await expect.poll(methods, { timeout: 60_000 }).toContain('channel')
  await expect(page.locator('main .post-skeleton').first()).toBeVisible()
  await expect(page.locator('main .header.skeleton-pulse')).toBeVisible()
  await releaseAnswer(page, 'channel')
  await expect(page.locator('main article.post')).toHaveCount(2)
  await expect(page.locator('main h1')).toHaveText('Demo studio')
  await expect(page.locator('main .post-skeleton')).toHaveCount(0)
  expect((await methods()).filter(method => method === 'channel')).toHaveLength(1)
  expect(await methods()).not.toContain('communityPosts')
})

const installClsObserver = () => {
  let cls = 0
  const shifts: { value: number, sources: string[] }[] = []
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries() as (PerformanceEntry & {
      value?: number
      hadRecentInput?: boolean
      sources?: { node?: Element | null }[]
    })[]) {
      if (!entry.hadRecentInput && typeof entry.value === 'number') {
        cls += entry.value
        shifts.push({
          value: entry.value,
          sources: (entry.sources ?? []).map((source) => {
            const node = source.node
            return node ? `${node.tagName.toLowerCase()}${node.className ? `.${String(node.className).trim().replace(/\s+/g, '.')}` : ''}` : 'unknown'
          }),
        })
      }
    }
  }).observe({ type: 'layout-shift', buffered: true })
  ;(window as unknown as { __cls?: () => { cls: number, shifts: typeof shifts } }).__cls = () => ({ cls, shifts })
}

for (const [label, viewport] of [
  ['desktop', { width: 1440, height: 900 }],
  ['phone', { width: 390, height: 844 }],
] as const) {
  test(`a channel's Videos tab hardly shifts as its answers arrive one by one (${label})`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await page.addInitScript(installClsObserver)
    await installMockChannel(page, {
      channel: {
        avatar: still(160, 160), banner: still(2800, 400, '#416573'), description: 'A description about the channel. '.repeat(4),
        subscriberCountText: '125K subscribers', videoCountText: '155 videos',
      },
      tabs: {
        HOME: {},
        VIDEOS: { videos: { items: mockVideos(30), playlists: [] }, sortOptions: ['Latest', 'Popular', 'Oldest'], appliedSort: 'Latest' },
        PLAYLISTS: {}, COMMUNITY: {}, ABOUT: {},
      },
      about: { links: [{ title: 'Studio', url: 'https://studio.example/' }, { title: 'Shop', url: 'https://shop.example/' }] },
    })
    await holdAnswers(page, ['channel', 'channelAbout'])
    await page.goto('/@demo/videos')
    // each answer waits until the page has drawn what stands in for it
    await expect(page.locator('main .header.skeleton-pulse')).toBeVisible({ timeout: 60_000 })
    await expect(page.locator('html')).toHaveAttribute('data-engine', 'ready', { timeout: 60_000 })
    await releaseAnswer(page, 'channel')
    await expect(page.locator('main h1')).toHaveText('Demo studio')
    await expect(page.locator('main article a.thumb').first()).toBeVisible()
    await expect(page.locator('main .links-skeleton')).toBeVisible()
    await releaseAnswer(page, 'channelAbout')
    await expect(page.locator('main .links:not(.links-skeleton)')).toBeVisible()
    await page.waitForTimeout(500)
    const { cls, shifts } = await page.evaluate(() =>
      (window as unknown as { __cls: () => { cls: number, shifts: { value: number, sources: string[] }[] } }).__cls())
    expect(cls, `${label} CLS shifts: ${JSON.stringify(shifts)}`).toBeLessThan(0.05)
  })
}
