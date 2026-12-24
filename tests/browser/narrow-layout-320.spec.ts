import type { Locator, Page } from '@playwright/test'

import { expect, hideFknNotice, test } from './test'

// Pages open at the narrowest one, and what is pressed is pressed there.
const NARROW_VIEWPORTS = [
  { label: '305x640 (320px minus 15px classic scrollbar)', width: 305, height: 640 },
  { label: '310x640 (320px minus 10px classic scrollbar)', width: 310, height: 640 },
  { label: '320x640', width: 320, height: 640 },
  { label: '390x844', width: 390, height: 844 },
  { label: '412x915', width: 412, height: 915 },
] as const

const expectNoDocumentOverflow = async (page: Page, context: string) => {
  await expect.poll(async () => {
    return page.evaluate(() => {
      const root = document.documentElement
      return { scrollWidth: root.scrollWidth, clientWidth: root.clientWidth }
    })
  }, { message: `expected scrollWidth === clientWidth on ${context}` }).toEqual({
    scrollWidth: await page.evaluate(() => document.documentElement.clientWidth),
    clientWidth: await page.evaluate(() => document.documentElement.clientWidth),
  })
}

const expectHeaderInsideClientWidth = async (page: Page, context: string) => {
  await expect(page.locator('header .end')).toBeVisible()
  const clientWidth = await page.evaluate(() => document.documentElement.clientWidth)
  const bounds = await page.evaluate(() => {
    const header = document.querySelector('header')
    if (!header) return null
    const end = header.querySelector('.end')
    const search = header.querySelector('button.open-search')
    return {
      headerRight: header.getBoundingClientRect().right,
      searchRight: search?.getBoundingClientRect().right ?? 0,
      endLeft: end?.getBoundingClientRect().left ?? 0,
      endRight: end?.getBoundingClientRect().right ?? 0,
    }
  })
  expect(bounds, context).not.toBeNull()
  expect(bounds!.headerRight, context).toBeLessThanOrEqual(clientWidth + 0.5)
  expect(bounds!.endRight, context).toBeLessThanOrEqual(clientWidth + 0.5)
  expect(bounds!.searchRight, context).toBeLessThanOrEqual(bounds!.endLeft + 0.5)
}

const keepHeaderOverHarness = async (page: Page) => {
  await page.evaluate(() => {
    const app = document.getElementById('app')
    if (!app) return
    // Search hides the shell with the hidden attribute. Watch overrides the shell's display rule.
    app.hidden = false
    app.style.removeProperty('display')
    const routePage = app.querySelector<HTMLElement>('.page')
    if (routePage) routePage.hidden = true
  })
}

/** Measures the open page at every width: the document never scrolls sideways, and `more` holds there too. */
const expectFits = async (page: Page, view: string, more?: (context: string) => Promise<void>) => {
  for (const { label, width, height } of NARROW_VIEWPORTS) {
    const context = `${view} at ${label}`
    await page.setViewportSize({ width, height })
    // what measures itself draws again a frame after the resize
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    await expectNoDocumentOverflow(page, context)
    await more?.(context)
  }
  await page.setViewportSize(NARROW_VIEWPORTS[0])
}

const expectScrollsInside = async (track: Locator, context: string) => {
  const { scrollWidth, clientWidth } = await track.evaluate(el => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }))
  expect(scrollWidth, context).toBeGreaterThan(clientWidth)
}

test('Search, Watch, and Appearance fit without horizontal scroll at every narrow width (APP-1105)', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await hideFknNotice(page)
  await page.setViewportSize(NARROW_VIEWPORTS[0])

  await page.goto('/settings?section=customization')
  const settingsMain = page.getByRole('main')
  await expect(settingsMain.locator('#custom-appearance')).toBeVisible({ timeout: 30_000 })
  await expect(settingsMain.getByRole('button', { name: 'Dark', exact: true })).toBeVisible()
  await expectFits(page, 'Settings Appearance', context => expectHeaderInsideClientWidth(page, context))
  const back = settingsMain.getByRole('link', { name: 'Back to Settings' })
  await back.click()
  const directory = settingsMain.getByRole('navigation', { name: 'Settings', exact: true })
  const links = directory.getByRole('link')
  await expect(links).toHaveCount(10)
  await expect(links.last().getByText('Privacy & sharing')).toBeVisible()
  await expectFits(page, 'Settings directory')
  await directory.getByRole('link', { name: 'Player controls' }).click()
  await expect(settingsMain.getByRole('button', { name: 'Edit player layout' })).toBeVisible()
  await expectFits(page, 'Settings Player')
  await back.click()
  await directory.getByRole('link', { name: 'Comments & emoji' }).click()
  await expect(settingsMain.getByRole('group', { name: 'Default skin tone', exact: true })).toBeVisible()
  await expectFits(page, 'Settings Emoji picker')

  // Search with mixed results, filter chips, Filters dialog, and Shorts shelf.
  await page.goto('/privacy?search_query=NASA')
  await expect(page.locator('header')).toBeVisible({ timeout: 30_000 })
  await page.evaluate(async () => {
    const harness = '/tests/browser/fixtures/mobile-search-harness.tsx'
    const { mountMobileSearch } = await import(harness) as { mountMobileSearch: () => void }
    mountMobileSearch()
  })
  await keepHeaderOverHarness(page)
  const searchRoot = page.locator('[data-mobile-search-harness]')
  await expect(searchRoot.locator('article.result').first()).toBeVisible({ timeout: 30_000 })
  await expectFits(page, 'Search', async (context) => {
    await expectHeaderInsideClientWidth(page, context)
    await expectScrollsInside(searchRoot.locator('.filter-chips'), context)
    await expectScrollsInside(searchRoot.getByRole('region', { name: 'Shorts', exact: true }).locator('.track').first(), context)
  })
  await searchRoot.getByRole('button', { name: 'Filters', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Search filters', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')

  // Watch with mobile actions and scrollable related chips rail.
  await page.goto('/privacy')
  await expect(page.locator('header')).toBeVisible({ timeout: 30_000 })
  const watchRoot = page.locator('[data-watch-harness]')
  await expect(async () => {
    if (await watchRoot.count() === 0) {
      await page.evaluate(async () => {
        const harness = '/tests/browser/fixtures/watch-harness.tsx'
        const { mountWatchHarness } = await import(harness) as { mountWatchHarness: (opts: Record<string, unknown>) => void }
        mountWatchHarness({ withChips: true, longDescription: true, likeCountText: '1.2M' })
      })
    }
    await expect(watchRoot.locator('h1.title')).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 20_000 })
  await keepHeaderOverHarness(page)
  await expectFits(page, 'Watch', async (context) => {
    await expectHeaderInsideClientWidth(page, context)
    const clientWidth = await page.evaluate(() => document.documentElement.clientWidth)
    for (const name of ['Like', 'Share', 'More actions']) {
      const box = await watchRoot.getByRole('button', { name, exact: true }).boundingBox()
      expect(box, `${name}, ${context}`).not.toBeNull()
      expect(box!.x + box!.width, `${name}, ${context}`).toBeLessThanOrEqual(clientWidth + 0.5)
    }
    await expectScrollsInside(watchRoot.getByRole('region', { name: 'Related video filters', exact: true }).locator('.track').first(), context)
  })
})
