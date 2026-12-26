import { EXPLORE_CHANNELS } from '../../src/routes/explore-shelves'
import { installEngineHook } from './mock-engine'
import { expect, hideFknNotice, test } from './test'

const SQUARE = '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="640"><rect width="640" height="640" fill="#c33"/></svg>'

/* A topic's page and a hashtag's, with rows as YouTube fills them: videos and Shorts of many makers in one row. */
test.beforeEach(async ({ page }) => {
  await hideFknNotice(page)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.route('https://*.ytimg.com/**', route => route.fulfill({ contentType: 'image/svg+xml', body: SQUARE }))
  await installEngineHook(page, () => {
    const video = (id: string, more: object = {}) => ({
      id, title: `About ${id}`, badges: [], durationSeconds: 60, thumbnail: `https://i.ytimg.com/vi/${id}/hq720.jpg`,
      viewCount: '690', publishedText: '37 min ago', channel: { id: `UC${id}`, name: `Maker of ${id}` }, ...more,
    })
    const videos = [
      video('mass'), video('clip', { isShort: true }), video('choir', { badges: ['Fundraiser', 'Members only'], isMembersOnly: true }),
      video('launch', { isUpcoming: true, durationSeconds: undefined, viewCount: '12,345 waiting', publishedText: 'Scheduled for 12/28/26, 11:00 AM' }),
    ]
    const shelf = (title: string, more: object) => ({ title, expandable: true, videos: [], shorts: [], playlists: [], channels: [], games: [], posts: [], ...more })
    return {
      call: ({ method, args, next }) => {
        if (method === 'session') return { signedIn: false, accounts: [] }
        if (method === 'hashtag') return { tag: 'news', tab: 'ALL', title: '#news', availableTabs: ['ALL', 'SHORTS'], items: videos }
        if (method !== 'channel') return next(...args)
        return {
          channel: { id: args[0], name: 'Topic' }, videos: { items: [], playlists: [] }, availableTabs: ['HOME'], tab: 'HOME', sortOptions: [], sortMenu: false, filterOptions: [],
          home: { shelves: [
            shelf('Top stories', { videos: videos.slice(0, 3) }),
            shelf('Coming up', { videos: videos.slice(3) }),
            shelf('Playlists', { playlists: [
              { id: 'PLown', title: 'Christmas Hits', thumbnail: 'https://i9.ytimg.com/s_p/PLown/sddefault.jpg', updatedText: 'Updated today' },
              { id: 'PLstill', title: 'Best of the year', thumbnail: 'https://i.ytimg.com/vi/mass/hqdefault.jpg' },
            ] }),
            shelf('Top live games', { expandable: false, games: [{ id: 'UCgame', title: 'Blocks', viewersText: '249K watching worldwide' }] }),
          ] },
        }
      },
    }
  })
})

test('a topic\'s page keeps a Short as wide as the videos beside it and opens it in the Shorts player', async ({ page }) => {
  await page.goto(`/channel/${EXPLORE_CHANNELS.News}`)
  const cards = page.getByRole('region', { name: 'Top stories' }).locator('article')
  await expect(cards).toHaveCount(3)
  const heights = await cards.locator('.thumb-wrap').evaluateAll(frames => frames.map(frame => Math.round(frame.getBoundingClientRect().height)))
  expect(new Set(heights).size, String(heights)).toBe(1)
  const short = cards.filter({ hasText: 'About clip' })
  await expect(short.getByRole('link', { name: 'About clip' })).toHaveAttribute('href', '/shorts/clip')
  await expect(short.locator('.badge')).toHaveText('')
  await expect(short.locator('[data-mark="shorts"]')).toBeVisible()
  // YouTube sends no picture of these makers, and no word behind the views
  await expect(cards.locator('.avatar')).toHaveText(['M', 'M', 'M'])
  await expect(cards.first().locator('.meta')).toHaveText('690 • 37 min ago')
})

test('a card says what YouTube labels it with, once, and when a stream begins', async ({ page }) => {
  await page.goto(`/channel/${EXPLORE_CHANNELS.News}`)
  const labelled = page.locator('article').filter({ hasText: 'About choir' })
  await expect(labelled.getByText('Fundraiser', { exact: true })).toBeVisible()
  await expect(labelled.getByText('Members only', { exact: true })).toHaveCount(1)
  const coming = page.locator('article').filter({ hasText: 'About launch' })
  await expect(coming.locator('.badge')).toHaveText('Upcoming')
  await expect(coming.locator('.meta')).toHaveText('12,345 waiting • Scheduled for 12/28/26, 11:00 AM')
  const cut = await coming.locator('.meta, .name').evaluateAll(lines => lines.map(line => line.scrollWidth > line.clientWidth))
  expect(cut, 'the maker and the hour are whole').toEqual([false, false])
})

test('a playlist\'s own square cover is whole, and says when it was updated', async ({ page }) => {
  await page.goto(`/channel/${EXPLORE_CHANNELS.Music}`)
  const lists = page.getByRole('region', { name: 'Playlists' }).locator('.card')
  await expect(lists.first()).toContainText('Updated today')
  await expect(lists.first().locator('.cover img')).toHaveCSS('object-fit', 'contain')
  await expect(lists.nth(1)).toContainText('View full playlist')
  await expect(lists.nth(1).locator('.cover img')).toHaveCSS('object-fit', 'cover')
})

test('a game says how many people watch it', async ({ page }) => {
  await page.goto(`/channel/${EXPLORE_CHANNELS.Gaming}`)
  await expect(page.getByRole('link', { name: /^Blocks/ })).toContainText('249K watching worldwide')
})

test('a hashtag\'s page says who made each video, three across', async ({ page }) => {
  await page.goto('/hashtag/news')
  const cards = page.locator('main article')
  await expect(cards).toHaveCount(4)
  const maker = cards.first().getByRole('link', { name: 'Maker of mass' }).last()
  await expect(maker).toHaveAttribute('href', '/channel/UCmass')
  await expect(maker.locator('.name')).toHaveCSS('font-size', '14px')
  await expect(cards.nth(1).getByRole('link', { name: 'About clip' })).toHaveAttribute('href', '/shorts/clip')
  const tops = await cards.evaluateAll(all => all.map(card => Math.round(card.getBoundingClientRect().top)))
  expect(tops.filter(top => top === tops[0])).toHaveLength(3)
})
