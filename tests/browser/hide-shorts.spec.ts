import type { Locator, Page } from '@playwright/test'

import { VISITOR_DATA } from './fixtures/youtube-session'
import { holdEnginePlayback } from './mock-engine'
import { expect, hideFknNotice, test } from './test'

const HARNESS = '/tests/browser/fixtures/hide-shorts-harness.tsx'

const seedHideShorts = (page: Page) => page.addInitScript(() => {
  if (window !== top || localStorage.getItem('yt-client:settings')) return
  localStorage.setItem('yt-client:settings', JSON.stringify({ hideShorts: true }))
})

const openReadySettings = async (page: Page) => {
  await page.goto('/settings')
  await expect(page.locator('html')).toHaveAttribute('data-engine', 'ready', { timeout: 90_000 })
}

const mountSurface = async (
  page: Page,
  surface: 'home' | 'search' | 'channel' | 'watch' | 'subscriptions' | 'history',
  mount: 'mountHome' | 'mountShelfHome' | 'mountPagedHome' | 'mountSearch' | 'mountChannel' | 'mountWatch' | 'mountSubscriptions' | 'mountHistory',
  readySelector: string,
) => {
  const container = page.locator(`[data-hide-shorts-harness="${surface}"]`)
  await expect(async () => {
    if (await container.count() === 0) {
      await page.evaluate(async ({ path, mount }) => {
        const harness = await import(path) as Record<string, () => void>
        harness[mount]!()
      }, { path: HARNESS, mount })
    }
    await expect(container.locator(readySelector).first()).toBeVisible({ timeout: 15_000 })
  }).toPass({ timeout: 120_000 })
  return container
}

const setHarnessHideShorts = async (page: Page, value: boolean) => {
  await page.evaluate(async ({ path, value }) => {
    const harness = await import(path) as { setHideShorts: (value: boolean) => void }
    harness.setHideShorts(value)
  }, { path: HARNESS, value })
}

const openHomeFilters = async (home: Locator) => {
  await home.getByRole('button', { name: 'Feed display settings' }).click()
  const panel = home.getByRole('complementary', { name: 'Feed display settings' })
  await panel.getByRole('tab', { name: 'Filters' }).click()
  return {
    local: panel.getByRole('checkbox', { name: 'Hide Shorts on Home', exact: true }),
    global: panel.getByRole('checkbox', { name: 'Shorts', exact: true }),
  }
}

test('Home hiding survives a reload and a global toggle while other Shorts destinations stay available', async ({ page }) => {
  await hideFknNotice(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/privacy')
  const mount = () => mountSurface(page, 'home', 'mountHome', 'a[href="/watch?v=home-video"]')
  const home = await mount()
  const { local, global } = await openHomeFilters(home)
  await expect(local).not.toBeChecked()
  await expect(home.getByText('Home Feed Short')).toBeVisible()
  await expect(home.getByText('Home Shelf Short')).toBeVisible()
  const signOf = (place: Locator) => place.locator('svg path').first().getAttribute('d')
  const shelfSign = await signOf(home.getByRole('region', { name: 'Shorts' }).locator('.shelf-head'))
  await global.check()
  await expect(local).toBeDisabled()
  await expect(local).not.toBeChecked()
  await expect(home.getByText('Home Feed Short')).toHaveCount(0)
  await expect(home.getByText('Home Shelf Short')).toHaveCount(0)
  await global.uncheck()
  await local.check()
  await expect(global).not.toBeChecked()
  await expect(home.getByText('Home Regular Video')).toBeVisible()
  await expect(home.getByText('Home Feed Short')).toHaveCount(0)
  await expect(home.getByText('Home Shelf Short')).toHaveCount(0)
  await global.check()
  await expect(local).toBeDisabled()
  await expect(local).toBeChecked()
  await global.uncheck()
  await expect(local).toBeEnabled()
  await expect(local).toBeChecked()
  await expect(home.getByText('Home Feed Short')).toHaveCount(0)

  await page.reload()
  const guideEntry = page.getByRole('navigation', { name: 'Guide' }).getByRole('link', { name: 'Shorts', exact: true })
  await expect(guideEntry).toBeVisible()
  expect(await signOf(guideEntry)).toBe(shelfSign)
  const reopened = await mount()
  await expect(reopened.getByText('Home Feed Short')).toHaveCount(0)
  await expect(reopened.getByText('Home Shelf Short')).toHaveCount(0)
  await expect((await openHomeFilters(reopened)).local).toBeChecked()
  const search = await mountSurface(page, 'search', 'mountSearch', 'a[href="/watch?v=search-video"]')
  await expect(search.getByText('Search Feed Short')).toBeVisible()
  await expect(search.getByText('Search Shelf Short')).toBeVisible()
  const channel = await mountSurface(page, 'channel', 'mountChannel', 'section[aria-label="Shorts"]')
  await expect(channel.getByRole('navigation', { name: 'Channel sections' }).getByRole('link', { name: 'Shorts' })).toBeVisible()
  await holdEnginePlayback(page)
  await page.goto('/shorts/y2Vqj-59Hqc')
  await expect(page.locator('[data-short-id="y2Vqj-59Hqc"]')).toHaveAttribute('data-active', 'true')
})

test('a shelf-only Home keeps Filters available to restore the shelf without a reload', async ({ page }) => {
  await hideFknNotice(page)
  await page.goto('/privacy')
  const home = await mountSurface(page, 'home', 'mountShelfHome', 'section[aria-label="Shorts"]')
  const { local } = await openHomeFilters(home)
  await local.check()
  await expect(home.getByText('Filters hide everything on this page.')).toBeVisible()
  await expect(home.getByText('Shelf Short 1')).toHaveCount(0)
  await home.getByRole('button', { name: 'Close feed settings' }).click()
  await (await openHomeFilters(home)).local.uncheck()
  await expect(home.getByText('Shelf Short 1')).toBeVisible()
  await expect(home.getByText('Filters hide everything on this page.')).toHaveCount(0)
})

test('Home-only filtering pauses after five hidden pages and keeps ordinary cards on the next one', async ({ page }) => {
  await hideFknNotice(page)
  await page.addInitScript(() => {
    if (window === top) localStorage.setItem('yt-client:feed-view', JSON.stringify({ hide: { homeShorts: true } }))
  })
  await page.goto('/privacy')
  const home = await mountSurface(page, 'home', 'mountPagedHome', '.load-more')
  await expect(home.getByText('Regular after hidden pages')).toHaveCount(0)
  await home.getByRole('button', { name: 'Load more' }).click()
  await expect(home.getByText('Regular after hidden pages')).toBeVisible()
  await expect(home.getByText(/^(Inline|Shelf) Short /)).toHaveCount(0)
  const { local } = await openHomeFilters(home)
  await local.uncheck()
  await expect(home.getByText(/^Inline Short /)).toHaveCount(6)
  await expect(home.getByText(/^Shelf Short /)).toHaveCount(6)
  await expect(home.getByText('Regular after hidden pages')).toBeVisible()
})

test('one Shorts visibility setting persists all three scopes and updates the Guide', async ({ page }) => {
  await hideFknNotice(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/settings')
  const scope = page.getByRole('combobox', { name: 'Show Shorts' })
  const guide = page.getByRole('dialog', { name: 'Guide' })
  const checkGuide = async (visible: boolean) => {
    await page.getByRole('button', { name: 'Guide', exact: true }).click()
    await expect(guide.getByRole('link', { name: 'Home', exact: true })).toBeVisible()
    await expect(guide.getByRole('link', { name: 'Subscriptions', exact: true })).toBeVisible()
    await expect(guide.getByRole('link', { name: 'Shorts', exact: true })).toHaveCount(visible ? 1 : 0)
    await guide.getByRole('button', { name: 'Close guide' }).click()
  }
  await expect(scope).toHaveValue('all')
  await checkGuide(true)
  await scope.selectOption('except-home')
  await page.reload()
  await expect(scope).toHaveValue('except-home')
  await checkGuide(true)
  await scope.selectOption('none')
  await expect(page.getByRole('checkbox', { name: 'Auto-advance Shorts' })).toHaveCount(0)
  await checkGuide(false)
  await page.reload()
  await expect(scope).toHaveValue('none')
  await page.setViewportSize({ width: 1100, height: 900 })
  await checkGuide(false)
  await scope.selectOption('all')
  await checkGuide(true)
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('yt-client:settings')!).hideShorts)).toBe(false)
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('yt-client:feed-view')!).hide.homeShorts)).toBe(false)
})

test('Hide Shorts redirects /shorts and channel Shorts tab routes cleanly', async ({ page }) => {
  await seedHideShorts(page)

  await page.goto('/shorts')
  await expect(page).toHaveURL('/')

  await page.goto('/shorts/y2Vqj-59Hqc?t=12')
  await expect(page).toHaveURL('/watch?v=y2Vqj-59Hqc&t=12')

  await page.goto('/@mkbhd/shorts')
  await expect(page).toHaveURL('/@mkbhd')

  await page.goto('/@mkbhd?tab=SHORTS')
  await expect(page).toHaveURL('/@mkbhd')
})

test('Hide Shorts removes Shorts from Home, Search, Channel, Watch, Subscriptions, and History and restores them when turned off', async ({ page }) => {
  test.setTimeout(180_000)
  const errors: Error[] = []
  page.on('pageerror', error => errors.push(error))
  // The six feeds use fixtures. Keep the unrelated catalog warm-up offline
  // too, so the page-error check measures these views even when CORS fails.
  await page.route('https://www.youtube.com/youtubei/v1/config?*', route => route.fulfill({
    headers: { 'access-control-allow-origin': '*' },
    json: { responseContext: { visitorData: VISITOR_DATA }, globalConfig: {} },
  }))
  await holdEnginePlayback(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await openReadySettings(page)

  const home = await mountSurface(page, 'home', 'mountHome', 'a[href="/watch?v=home-video"]')
  await expect(home.getByText('Home Feed Short')).toBeVisible()
  await expect(home.getByText('Home Shelf Short')).toBeVisible()

  await setHarnessHideShorts(page, true)
  await expect(home.getByText('Home Regular Video')).toBeVisible()
  await expect(home.getByText('Home Feed Short')).toHaveCount(0)
  await expect(home.getByText('Home Shelf Short')).toHaveCount(0)
  await expect(home.locator('a[href^="/shorts/"]')).toHaveCount(0)

  await setHarnessHideShorts(page, false)
  await expect(home.getByText('Home Feed Short')).toBeVisible()
  await expect(home.getByText('Home Shelf Short')).toBeVisible()

  const search = await mountSurface(page, 'search', 'mountSearch', 'a[href="/watch?v=search-video"]')
  await expect(search.getByRole('link', { name: 'Shorts', exact: true })).toBeVisible()
  await expect(search.getByText('Search Feed Short')).toBeVisible()
  await expect(search.getByText('Search Shelf Short')).toBeVisible()
  await expect(search.getByText('Carousel Short')).toBeVisible()
  await expect(search.getByText('Card Short')).toBeVisible()

  await setHarnessHideShorts(page, true)
  await expect(search.getByRole('link', { name: 'Shorts', exact: true })).toHaveCount(0)
  await expect(search.getByText('Search Regular Video')).toBeVisible()
  await expect(search.getByText('Carousel Regular Video')).toBeVisible()
  await expect(search.getByText('Card Regular Video')).toBeVisible()
  await expect(search.getByText('Search Feed Short')).toHaveCount(0)
  await expect(search.getByText('Search Shelf Short')).toHaveCount(0)
  await expect(search.getByText('Carousel Short')).toHaveCount(0)
  await expect(search.getByText('Card Short')).toHaveCount(0)
  await expect(search.locator('a[href^="/shorts/"]')).toHaveCount(0)

  await search.getByRole('button', { name: /^Type/ }).click()
  const type = page.getByRole('menu', { name: 'Type' })
  await expect(type.getByRole('menuitemradio')).toHaveText(['Videos', 'Channels', 'Playlists', 'Movies'])
  await expect(type.getByRole('menuitem', { name: 'Hide Shorts settings' })).toHaveAttribute('href', '/settings?section=home&setting=hide-shorts')
  await page.keyboard.press('Escape')

  await page.evaluate(async (path) => {
    const harness = await import(path) as { mountSearch: (search?: string) => void }
    harness.mountSearch('?search_query=test&type=SHORTS')
  }, HARNESS)
  await expect(search.getByText('Search Regular Video')).toBeVisible()
  await expect(search.getByRole('link', { name: 'All', exact: true })).toHaveAttribute('aria-current', 'true')
  await expect(search.getByText('Search Feed Short')).toHaveCount(0)

  await setHarnessHideShorts(page, false)
  await expect(search.getByRole('link', { name: 'Shorts', exact: true })).toBeVisible()
  await expect(search.getByText('Search Shelf Short')).toBeVisible()

  const channel = await mountSurface(page, 'channel', 'mountChannel', 'section[aria-label="Shorts"]')
  const tabs = channel.getByRole('navigation', { name: 'Channel sections' })
  await expect(tabs.getByRole('link', { name: 'Shorts', exact: true })).toBeVisible()
  await expect(channel.locator('section[aria-label="Shorts"]')).toBeVisible()

  await setHarnessHideShorts(page, true)
  await expect(tabs.getByRole('link', { name: 'Shorts', exact: true })).toHaveCount(0)
  await expect(tabs.getByRole('link', { name: 'Videos', exact: true })).toBeVisible()
  await expect(channel.locator('section[aria-label="Shorts"]')).toHaveCount(0)
  await expect(channel.locator('a[href^="/shorts/"]')).toHaveCount(0)

  const watch = await mountSurface(page, 'watch', 'mountWatch', 'a[href="/watch?v=watch-related-video"]')
  await expect(watch.getByText('Related Regular Video')).toBeVisible()
  await expect(watch.getByText('Related Short Video')).toHaveCount(0)

  await page.setViewportSize({ width: 900, height: 900 })
  await expect(watch.locator('.related-grid')).toBeVisible()
  await expect(watch.locator('.related-grid').getByText('Related Regular Video')).toBeVisible()
  await expect(watch.locator('.related-grid').getByText('Related Short Video')).toHaveCount(0)

  await setHarnessHideShorts(page, false)
  await expect(watch.locator('.related-grid').getByText('Related Short Video')).toBeVisible()
  await expect(watch.locator('.related-grid article', { hasText: 'Related Short Video' })).not.toHaveClass(/\bshort\b/)

  await page.setViewportSize({ width: 1280, height: 900 })
  await expect(watch.getByText('Related Short Video')).toBeVisible()

  const subs = await mountSurface(page, 'subscriptions', 'mountSubscriptions', 'a[href="/watch?v=sub-video"]')
  await expect(subs.getByText('Subscription Short')).toBeVisible()

  await setHarnessHideShorts(page, true)
  await expect(subs.getByText('Subscription Regular Video')).toBeVisible()
  await expect(subs.getByText('Subscription Short')).toHaveCount(0)

  const hist = await mountSurface(page, 'history', 'mountHistory', 'a[href="/watch?v=hist-video"]')
  await expect(hist.getByText('History Regular Video')).toBeVisible()
  await expect(hist.getByText('History Short', { exact: true })).toHaveCount(0)
  await expect(hist.getByText('Yesterday')).toHaveCount(0)

  await setHarnessHideShorts(page, false)
  await expect(hist.getByText('History Short', { exact: true })).toBeVisible()
  await expect(hist.getByText('Yesterday')).toBeVisible()

  expect(errors).toEqual([])
})

test('a portrait Short in a mixed Home grid keeps the video row compact and the Shorts shelf vertical', async ({ page }) => {
  await hideFknNotice(page)
  await page.setViewportSize({ width: 3440, height: 1440 })
  await page.goto('/privacy')
  const home = await mountSurface(page, 'home', 'mountHome', '[data-kb-card-key="video:home-short"]')
  const regular = home.locator('[data-kb-card-key="video:home-video"]')
  const short = home.locator('[data-kb-card-key="video:home-short"]')
  const shelf = home.locator('[data-kb-card-key="short:home-shelf-short"]')
  for (const width of [3440, 1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    const normal = (await regular.locator('.thumb-wrap').boundingBox())!
    const inline = (await short.locator('.thumb-wrap').boundingBox())!
    const vertical = (await shelf.locator('.thumb-wrap').boundingBox())!
    expect(inline.width / inline.height).toBeCloseTo(16 / 9, 2)
    expect(Math.abs(inline.height - normal.height)).toBeLessThan(1)
    expect(vertical.height).toBeGreaterThan(vertical.width)
    if (width > 500) {
      expect(inline.y).toBeCloseTo(normal.y, 0)
      const details = (await regular.locator('.details').boundingBox())!
      const card = (await regular.boundingBox())!
      expect(card.height - (details.y + details.height - card.y)).toBeLessThan(2)
    }
  }
  await expect(short.getByText('Home Feed Short')).toBeVisible()
  await expect(shelf.locator('[data-kb-card-primary]')).toHaveAttribute('href', '/shorts/home-shelf-short')
})
