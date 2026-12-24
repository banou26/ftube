import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

const HARNESS = '/tests/browser/fixtures/home-harness.tsx'

test('a link click reads Home anew, and going back to it shows the feed it showed', async ({ page }) => {
  test.setTimeout(180_000)
  await page.goto('/settings')
  await expect(page.locator('html')).toHaveAttribute('data-engine', 'ready', { timeout: 90_000 })
  const home = page.locator('[data-cached-home-harness]')
  const first = home.locator('a[href^="/watch?v="]').first()
  // the harness's first import can add a dependency for the dev server to bundle, which reloads the page under it
  await expect(async () => {
    if (await home.count() === 0) {
      await page.evaluate(async (path) => (await import(path) as typeof import('./fixtures/home-harness')).mountCachedHome(), HARNESS)
    }
    await expect(first).toHaveAttribute('href', '/watch?v=video-1', { timeout: 15_000 })
  }).toPass({ timeout: 120_000 })
  const reopen = (how: 'pushState' | 'popstate') => page.evaluate(async ({ path, how }) =>
    (await import(path) as typeof import('./fixtures/home-harness')).reopenHome(how), { path: HARNESS, how })

  await reopen('pushState')
  await expect(first).toHaveAttribute('href', '/watch?v=video-2')
  await reopen('popstate')
  await expect(first).toHaveAttribute('href', '/watch?v=video-2')
  // the third read answers video-3 only if going back read nothing
  await reopen('pushState')
  await expect(first).toHaveAttribute('href', '/watch?v=video-3')
})

test('filtering Home by clicking topic chips updates videos and restores All without duplicating the localized All chip', async ({ page }) => {
  test.setTimeout(180_000)
  await page.goto('/privacy')
  const home = page.locator('[data-filterable-home-harness]')
  await expect(async () => {
    if (await home.count() === 0) {
      await page.evaluate(async (path) => (await import(path) as typeof import('./fixtures/home-harness')).mountFilterableHome(), HARNESS)
    }
    await expect(home.locator('a[href="/watch?v=base-1-1"]').first()).toBeVisible({ timeout: 15_000 })
  }).toPass({ timeout: 120_000 })

  const chips = home.locator('.rail .chip')
  await expect(chips).toHaveText(['All', 'Jeux vidéo', 'Musique', 'Podcasts'])
  const allChip = home.getByRole('button', { name: 'All', exact: true })
  const musiqueChip = home.getByRole('button', { name: 'Musique', exact: true })
  const podcastsChip = home.getByRole('button', { name: 'Podcasts', exact: true })

  await expect(allChip).toHaveAttribute('aria-pressed', 'true')
  await expect(musiqueChip).toHaveAttribute('aria-pressed', 'false')
  await expect(home.getByText('Home Video 1')).toBeVisible()

  await musiqueChip.click()
  await expect(musiqueChip).toHaveAttribute('aria-pressed', 'true')
  await expect(allChip).toHaveAttribute('aria-pressed', 'false')
  await expect(home.getByText('Musique Track One')).toBeVisible()
  await expect(home.getByText('Musique Album Live')).toBeVisible()
  await expect(home.getByText('Home Video 1')).toHaveCount(0)

  await podcastsChip.click()
  await expect(podcastsChip).toHaveAttribute('aria-pressed', 'true')
  await expect(musiqueChip).toHaveAttribute('aria-pressed', 'false')
  await expect(home.getByText('Podcast Episode 42')).toBeVisible()
  await expect(home.getByText('Musique Track One')).toHaveCount(0)

  await allChip.click()
  await expect(allChip).toHaveAttribute('aria-pressed', 'true')
  await expect(podcastsChip).toHaveAttribute('aria-pressed', 'false')
  await expect(home.getByText('Home Video 2')).toBeVisible()
  await expect(home.getByText('Podcast Episode 42')).toHaveCount(0)
  await expect(chips).toHaveText(['All', 'Jeux vidéo', 'Musique', 'Podcasts'])
})

test('a signed-out Home that was empty fills on a later visit, and going back to it keeps its feed and its place', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  // YouTube recommends nothing before somebody watched a video, and something else at each visit after that
  await installEngineHook(page, () => {
    let visits = 0
    return {
      call: ({ method, args, next }) => {
        if (method !== 'home') return next(...args)
        visits += 1
        const visit = visits
        const items = Array.from({ length: visit === 1 ? 0 : 40 }, (_, index) => ({
          id: `v${visit}-${index}`, title: `Pick ${visit}.${index}`, badges: [], channel: { id: 'UCyyyyyyyyyyyyyyyyyyyyyy', name: 'Channel One' },
        }))
        return { items, shorts: [], playlists: [], newsShelves: [], chips: [] }
      },
    }
  })
  await page.goto('/')
  const empty = page.getByRole('heading', { name: 'Try searching to get started' })
  const invitation = page.getByText("Start watching videos to help us build a feed of videos you'll love.", { exact: true })
  await expect(empty).toBeVisible({ timeout: 60_000 })
  await expect(invitation).toBeVisible()

  await page.locator('header').getByRole('link', { name: 'Settings', exact: true }).click()
  await expect(page).toHaveURL(/\/settings$/)
  await page.getByRole('link', { name: 'FTube home' }).click()
  const titles = page.locator('main article h3 a')
  await expect(titles).toHaveCount(40)
  await expect(empty).toHaveCount(0)
  await expect(invitation).toHaveCount(0)

  const firstTitles = async () => (await titles.allTextContents()).slice(0, 6)
  const shown = await firstTitles()
  await page.evaluate(() => scrollTo(0, 1000))
  const href = await titles.evaluateAll(anchors => anchors.find((anchor) => {
    const { top, bottom } = anchor.getBoundingClientRect()
    return top > 150 && bottom < innerHeight - 50
  })?.getAttribute('href'))
  const clicked = page.locator(`main article h3 a[href="${href}"]`)
  await clicked.click()
  await expect(page).toHaveURL(/\/watch\?v=/)
  await page.goBack()
  await expect(page).toHaveURL(/\/$/)
  await expect.poll(firstTitles).toEqual(shown)
  await expect(clicked).toBeInViewport()
})
