import { installEngineHook } from './mock-engine'
import { expect, hideFknNotice, test } from './test'

test.beforeEach(async ({ page }) => {
  await hideFknNotice(page)
  await page.addInitScript(() => {
    if (window === top && !localStorage.getItem('yt-client:feed-view')) {
      localStorage.setItem('yt-client:feed-view', JSON.stringify({ hide: { homeNews: false } }))
    }
  })
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await installEngineHook(page, () => {
    const channel = { id: 'UC_news_1', name: 'News Desk' }
    const video = (id: string, title: string) => ({
      id,
      title,
      durationSeconds: 195,
      viewCount: '42K views',
      publishedText: '1 hour ago',
      badges: [],
      channel,
    })
    return {
      call: ({ method, next }) => {
        switch (method) {
          case 'session': return {
            signedIn: true,
            name: 'Viewer',
            handle: 'viewer',
            accounts: [{ id: 'UC_viewer', name: 'Viewer', selected: true }],
          }
          case 'unseenNotificationCount': return 0
          case 'subscribedChannels': return [channel]
          case 'history': return { sections: [], isPaused: false }
          case 'playlists': return { items: [], playlists: [] }
          case 'subscriptions': return { items: [], posts: [], playlists: [] }
          case 'home':
            return {
              items: [
                video('news-0', 'Breaking Story 0'),
                ...Array.from({ length: 4 }, (_, i) => video(`regular-${i}`, `Regular Video ${i}`)),
              ],
              newsShelves: [
                {
                  title: 'Breaking news',
                  videos: Array.from({ length: 6 }, (_, i) => video(`news-${i}`, `Breaking Story ${i}`)),
                },
              ],
              shorts: [],
              playlists: [],
              chips: [{ id: 'ALL', label: 'All', selected: true }],
            }
          default: return next()
        }
      },
    }
  }, undefined)
})

test('renders Home news shelves separately, toggles Show more/less, and persists dismissal and restore', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 })
  await page.goto('/')

  const shelf = page.getByRole('region', { name: 'Breaking news', exact: true })
  await expect(shelf).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('Regular Video 0', { exact: true })).toBeVisible()
  await expect(page.getByText('Regular Video 3', { exact: true })).toBeVisible()

  // Initial view shows 4 cards and expands to all 6 without duplicating news videos in the grid.
  await expect(shelf.locator('article')).toHaveCount(4)
  await expect(page.getByRole('article', { name: /^Breaking Story / })).toHaveCount(4)

  const toggle = shelf.getByRole('button', { name: 'Show more', exact: true })
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await toggle.click()
  await expect(shelf.locator('article')).toHaveCount(6)
  await expect(page.getByRole('article', { name: /^Breaking Story / })).toHaveCount(6)
  await expect(shelf.getByRole('button', { name: 'Show less', exact: true })).toHaveAttribute('aria-expanded', 'true')

  await shelf.getByRole('button', { name: 'Show less', exact: true }).click()
  await expect(shelf.locator('article')).toHaveCount(4)

  // Dismissing hides the shelf, records hide.homeNews, and can be undone via the toast.
  await shelf.getByRole('button', { name: 'Dismiss Breaking news', exact: true }).click()
  await expect(shelf).toHaveCount(0)
  await expect(page.getByRole('article', { name: /^Breaking Story / })).toHaveCount(0)
  await expect(page.getByText('Hidden on Home · Breaking news', { exact: true })).toBeVisible()
  const hiddenSettings = await page.evaluate(() => JSON.parse(localStorage.getItem('yt-client:feed-view')!))
  expect(hiddenSettings.hide.homeNews).toBe(true)

  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(shelf).toBeVisible()
  await expect(shelf.locator('article')).toHaveCount(4)
  const restoredSettings = await page.evaluate(() => JSON.parse(localStorage.getItem('yt-client:feed-view')!))
  expect(restoredSettings.hide.homeNews).toBe(false)

  // Dismissing stays hidden across reloads without leaking news cards into the grid.
  await shelf.getByRole('button', { name: 'Dismiss Breaking news', exact: true }).click()
  await expect(shelf).toHaveCount(0)
  await page.reload()
  await expect(page.getByText('Regular Video 0', { exact: true })).toBeVisible()
  await expect(shelf).toHaveCount(0)
  await expect(page.getByRole('article', { name: /^Breaking Story / })).toHaveCount(0)

  // Settings search finds "News shelves on Home" and toggling it restores the shelf.
  await page.goto('/settings')
  const search = page.getByRole('combobox', { name: 'Search settings', exact: true })
  await expect(search).toBeVisible({ timeout: 30_000 })
  await search.fill('breaking news')
  const option = page.getByRole('option', { name: /News shelves on Home/ })
  await expect(option).toBeVisible()
  await option.click()
  await expect(page).toHaveURL(/\/settings\?section=home&setting=home-news$/)
  const checkbox = page.getByRole('checkbox', { name: 'News shelves on Home', exact: true })
  await expect(checkbox).toBeFocused()
  await expect(checkbox).not.toBeChecked()
  await checkbox.check()
  const unhiddenSettings = await page.evaluate(() => JSON.parse(localStorage.getItem('yt-client:feed-view')!))
  expect(unhiddenSettings.hide.homeNews).toBe(false)

  await page.goto('/')
  await expect(shelf).toBeVisible({ timeout: 30_000 })
  await expect(shelf.locator('article')).toHaveCount(4)
})
