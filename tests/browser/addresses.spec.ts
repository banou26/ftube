import { installEngineHook } from './mock-engine'
import { expect, test } from './test'

/* youtube.com answers each of these addresses with a page of its own, checked headless on 2026-11-10. This client keeps
   most of those pages under another route, so the address either bounces there or opens the same page in place. */

test('preserves standalone /embed params and playlist index across /watch/:id and /live/:id redirects and opens /gaming and /user/<name> on their channels (APP-1106)', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', () => {})
  await page.route('https://www.youtube.com/**', () => {})
  await page.route('**/__yt_engine__/**', () => {})

  for (const viewport of [{ width: 1280, height: 800 }, { width: 412, height: 915 }]) {
    await page.setViewportSize(viewport)
    await page.goto('/embed/hMbNlxJhR7k?list=PL2aBZuCeDwlQvNtHhNJtarm9OewQwVntv&index=5&start=30', { waitUntil: 'domcontentloaded' })
    await expect(page).toHaveURL('/embed/hMbNlxJhR7k?list=PL2aBZuCeDwlQvNtHhNJtarm9OewQwVntv&index=5&start=30')
    await expect(page.locator('[data-embed-root="true"][data-embed-video-id="hMbNlxJhR7k"]')).toBeVisible({ timeout: 15_000 })
    await expect(page.locator('header')).toHaveCount(0)
  }

  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/watch/hMbNlxJhR7k?list=PL2aBZuCeDwlQvNtHhNJtarm9OewQwVntv&index=5&t=30', { waitUntil: 'domcontentloaded' })
  await expect(page).toHaveURL('/watch?v=hMbNlxJhR7k&list=PL2aBZuCeDwlQvNtHhNJtarm9OewQwVntv&index=5&t=30')

  await page.goto('/live/hMbNlxJhR7k?list=PL2aBZuCeDwlQvNtHhNJtarm9OewQwVntv&index=5&t=30&si=shared', { waitUntil: 'domcontentloaded' })
  await expect(page).toHaveURL('/watch?v=hMbNlxJhR7k&list=PL2aBZuCeDwlQvNtHhNJtarm9OewQwVntv&index=5&t=30')

  // the Gaming topic channel
  await page.goto('/gaming', { waitUntil: 'domcontentloaded' })
  await expect(page).toHaveURL('/channel/UCOpNcN46UbXVtpKMrmU4Abg')

  // a channel's oldest kind of address keeps its name and takes the tab along
  await page.goto('/user/marquesbrownlee?tab=PLAYLISTS', { waitUntil: 'domcontentloaded' })
  await expect(page).toHaveURL('/user/marquesbrownlee/playlists')
})

test('opens /c/<name> on the channel, and its tabs under the channel\'s handle', async ({ page }) => {
  test.setTimeout(180_000)
  await page.goto('/c/mkbhd')
  await expect(page.locator('main h1')).toHaveText('Marques Brownlee', { timeout: 120_000 })
  await expect(page).toHaveURL('/c/mkbhd')
  await page.getByRole('navigation', { name: 'Channel sections' }).getByRole('link', { name: 'Videos', exact: true }).click()
  await expect(page).toHaveURL('/@mkbhd/videos')
  await expect(page.locator('main article a[href^="/watch?v="]').first()).toBeVisible({ timeout: 120_000 })
})

test('opens /hashtag/<tag> on the hashtag page and navigates to its Shorts tab', async ({ page }) => {
  test.setTimeout(180_000)
  await installEngineHook(page, () => ({
    call: ({ method, args, next }) => {
      if (method !== 'hashtag') return next(...args)
      const [tag, tab] = args as [string, string]
      const isShort = tab === 'SHORTS'
      return {
        tag, tab, title: `#${tag}`, availableTabs: ['ALL', 'SHORTS'],
        items: [{ id: isShort ? 'asmrshort01' : 'asmrvideo01', title: 'Rain on a window', channel: { id: 'UCsample', name: 'Field notes' }, isShort, badges: [] }],
      }
    },
  }))
  await page.goto('/hashtag/ASMR')
  await expect(page).toHaveURL('/hashtag/asmr')
  await expect(page.locator('main h1')).toHaveText('#asmr', { timeout: 120_000 })
  await expect(page.locator('main article a[href^="/watch?v=asmrvideo01"]').first()).toBeVisible()

  await page.getByRole('navigation', { name: 'Hashtag sections' }).getByRole('link', { name: 'Shorts', exact: true }).click()
  await expect(page).toHaveURL('/hashtag/asmr/shorts')
  await expect(page.locator('main a[href^="/shorts/asmrshort01"]').first()).toBeVisible()
})

test('finds the videos and the Shorts of a real hashtag', { tag: '@youtube' }, async ({ page }) => {
  test.setTimeout(180_000)
  await page.goto('/hashtag/asmr')
  await expect(page.locator('main article a[href^="/watch?v="]').first()).toBeVisible({ timeout: 120_000 })
  await page.getByRole('navigation', { name: 'Hashtag sections' }).getByRole('link', { name: 'Shorts', exact: true }).click()
  await expect(page.locator('main a[href^="/shorts/"]').first()).toBeVisible({ timeout: 120_000 })
})

test("goes on after the first Shorts of a real hashtag on somebody's first visit", { tag: '@youtube' }, async ({ page }) => {
  test.setTimeout(180_000)
  await page.goto('/hashtag/minecraft/shorts')
  const shorts = page.locator('main a[href^="/shorts/"]')
  await expect(shorts.first()).toBeVisible({ timeout: 120_000 })
  const first = await shorts.count()
  await expect(async () => {
    await shorts.last().scrollIntoViewIfNeeded()
    expect(await shorts.count()).toBeGreaterThan(first)
  }).toPass({ timeout: 60_000 })
})
